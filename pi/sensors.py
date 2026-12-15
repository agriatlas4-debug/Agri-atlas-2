"""
Sensor layer for the Raspberry Pi.

The hardware in the Kinigi prototype is:
  Air temp / RH ........ DHT11 (GPIO4)
  Air quality .......... MQ135 D0 (GPIO27) + A0 (ADS1115 A0)
  CO2 .................. MQ135 estimate
  Flammable gas / smoke FC-22 (MQ-2 family) AOUT (ADS1115 A1, 1:1 divider)
  Soil probe ........... RS485 probe behind an Arduino Nano + HW-97 (MAX485)
                         bridge on USB serial, AGRI_NPK_BACKEND=nano:
                         9600 8N1, slave 1. The bridge autodetects the map:
                           JXBS-3001-NPK-RS  0x001E..0x0020 = N, P, K (mg/kg);
                                             no moisture/temp/EC/pH channel.
                           JXBS-3001-TR-RS   0x0000..0x0006 = moisture,
                                             temperature, EC, pH, N, P, K.
                         It prints one list block per sample, already in
                         engineering units:
                           SOIL sample
                             n           : 36 mg/kg
                           ----------------------------------------
                         A channel the fitted probe does not have reads
                         "no sensor" and is reported as null, listed under
                         _meta.not_measured_channels.

There is no simulator: a channel that cannot be read is reported as null and
the API lists it under _meta.missing_channels. The dashboard shows "no data"
for those channels instead of inventing a value.

Environment overrides:
  AGRI_DHT_PIN=4  AGRI_MQ135_D0_PIN=27
  AGRI_NPK_PORT=/dev/serial0  AGRI_NPK_BAUD=9600  AGRI_NPK_ADDRESS=1
  AGRI_RS485_DE_PIN=17
  AGRI_NPK_BACKEND=uart|nano  AGRI_NANO_PORT=/dev/ttyUSB0  AGRI_NANO_BAUD=115200
  AGRI_MQ135_R0=103.7  AGRI_FC22_R0=3.0
  AGRI_MQ_BACKEND=ads|nano (nano = MQ135 A0 on the soil bridge Nano A2,
  direct 0-5V, no divider; AGRI_MQ_NANO_DIVIDER=2.0 only if a divider
  is kept in-circuit)
  AGRI_FC22_BACKEND=ads|nano (nano = FC-22 AOUT on the soil bridge Nano
  A3, direct 0-5V; AGRI_FC22_NANO_DIVIDER only if a divider is kept)
"""
import os
import statistics
import threading
import time

DHT_PIN = int(os.environ.get("AGRI_DHT_PIN", "4"))
MQ135_D0_PIN = int(os.environ.get("AGRI_MQ135_D0_PIN", "27"))
ADS_ADDRESS = 0x48

# MQ135 calibration from the old agri-atlas config (clean air, 2026-10-10).
MQ135_RL = 10.0
MQ135_R0 = float(os.environ.get("AGRI_MQ135_R0", "103.7"))
MQ135_VCC = 5.0
MQ135_DIVIDER = 2.0
# MQ135 analog source: "ads" (ADS1115 A0 via 1:1 divider, default) or
# "nano" (soil-bridge Nano ADC A2, direct 0-5V; set AGRI_MQ_NANO_DIVIDER
# to the divider ratio only if a divider stays in-circuit).
MQ_BACKEND = os.environ.get("AGRI_MQ_BACKEND", "ads").strip().lower()
MQ_NANO_DIVIDER = float(os.environ.get("AGRI_MQ_NANO_DIVIDER", "1.0"))

# FC-22 (MQ-2 family) flammable-gas / smoke sensor on ADS1115 A1. It is NOT an
# oxygen sensor: it responds to reducing gases (LPG, propane, CH4, CO, H2,
# alcohol, smoke). The heater needs 24-48 h burn-in before readings settle.
# AOUT swings to ~5 V, so it goes through the same 1:1 divider as the MQ135.
#
# The ppm value is the datasheet CH4 curve, not a calibrated measurement: an
# MQ-2 cannot resolve single-digit ppm. AGRI_FC22_R0 is the tuning knob: ppm
# scales as (R0/Rs)^2.7, so a clean-air baseline above the 5 ppm warning means
# R0 is too large — lower it until fresh air reads a couple of ppm. A default
# of 3 kOhm puts a typical 30 kOhm clean-air element at ~2 ppm.
FC22_RL = 10.0
FC22_R0 = float(os.environ.get("AGRI_FC22_R0", "3.0"))
FC22_VCC = 5.0
FC22_DIVIDER = 2.0
FC22_A = float(os.environ.get("AGRI_FC22_A", "1000.0"))   # ppm at Rs/R0 = 1
FC22_B = float(os.environ.get("AGRI_FC22_B", "-2.7"))     # CH4 curve slope
FC22_CHANNEL = 1                                          # ADS1115 A1
# FC-22 analog source: "ads" (ADS1115 A1 via 1:1 divider, default) or
# "nano" (soil-bridge Nano ADC A3, direct 0-5V, no divider).
FC22_BACKEND = os.environ.get("AGRI_FC22_BACKEND", "ads").strip().lower()
FC22_NANO_DIVIDER = float(os.environ.get("AGRI_FC22_NANO_DIVIDER", "1.0"))

# NPK-RS soil probe (JXBS-3001-NPK-RS) behind an HW-97 (MAX485) module on the
# GPIO UART. RE and DE are jumpered together and driven by one GPIO: HIGH
# transmits, LOW receives. /dev/serial0 is the GPIO UART (see config.txt
# enable_uart). This path is untested here — no RS485 dongle is fitted, so the
# live rig uses the Nano bridge instead: AGRI_NPK_BACKEND=nano
# (see firmware/nano_soil_bridge).
NPK_BACKEND = os.environ.get("AGRI_NPK_BACKEND", "uart").lower()
NPK_PORT = os.environ.get("AGRI_NPK_PORT", "/dev/serial0")
NPK_BAUD = int(os.environ.get("AGRI_NPK_BAUD", "9600"))
NPK_ADDRESS = int(os.environ.get("AGRI_NPK_ADDRESS", "1"))
RS485_DE_PIN = int(os.environ.get("AGRI_RS485_DE_PIN", "17"))

NANO_PORT = os.environ.get("AGRI_NANO_PORT", "/dev/ttyUSB0")
NANO_BAUD = int(os.environ.get("AGRI_NANO_BAUD", "115200"))

# Soil channels in bridge wire order and the scale from raw register units to
# engineering units for the 7-in-1 map (JXBS-3001-TR-RS). The NPK-RS map only
# fills n/p/k, whose scale is 1.
SOIL_CHANNELS = ("moisture", "temperature", "ec", "ph", "n", "p", "k")
SOIL_SCALE = (0.1, 0.1, 1.0, 0.1, 1.0, 1.0, 1.0)
SOIL_ROUND = (1, 1, 0, 1, 0, 0, 0)
SOIL_TO_READING = (("moisture", "moist"), ("temperature", "soilTemp"),
                   ("ec", "ec"), ("ph", "ph"),
                   ("n", "n"), ("p", "p"), ("k", "k"))

# The bridge prints one list block per sample, closed by a line of dashes:
#
#   SOIL sample
#     n           : 36 mg/kg
#     ...
#   ----------------------------------------
#
# and "SOIL error" with a reason when the probe cannot be read.
SOIL_SAMPLE_HEADER = "SOIL sample"
SOIL_ERROR_HEADER = "SOIL error"

_hw = {}
_hw_lock = threading.Lock()
_failed_at = {}

_dht_lock = threading.Lock()
_dht_at = 0.0
_dht_value = None
_dht_started = False
_dht_stop = False

_adc_lock = threading.Lock()
_adc_chans = {}

_npk_lock = threading.Lock()
_npk_at = 0.0
_npk_value = None
_npk_warn_at = float("-inf")  # -inf, not 0: uptime can be < 300 s at boot

_rs485_de = None
_rs485_de_failed = False

_nano_lock = threading.Lock()
_nano_started = False
_nano_stop = False
_nano_value = None
_nano_absent = set()         # soil channels the probe says it does not have
_nano_at = 0.0
_nano_air_value = None       # latest {"mq135": raw, "mq_d0": 0|1, "fc22": raw} from the bridge
_nano_air_at = 0.0
_nano_warn_at = float("-inf")
_nano_link_at = 0.0          # last time a well-formed frame arrived from the probe


def _nano_link_ok():
    """True while the bridge is delivering valid frames, even all-zero ones.

    Tells "probe out of soil / sensing dead" apart from "wiring is broken".
    """
    with _nano_lock:
        return time.monotonic() - _nano_link_at < 15.0


def _num_or_none(text):
    """Bridge field to float, or None when the field is empty.

    An empty field means "this probe has no such channel" (the NPK-only probe
    sends four of them), which is different from a value of zero.
    """
    text = text.strip()
    if text == "":
        return None
    return float(text)


def _parse_soil_block(rows):
    """[('moisture', '23.5 %'), ...] -> dict in engineering units.

    The bridge prints engineering units itself (it applies the 0.1 scalings for
    the 7-in-1 channels), so nothing is scaled here. A channel the fitted probe
    does not have reads "no sensor" and stays None.
    """
    values = dict.fromkeys(SOIL_CHANNELS)
    seen = False
    for name, text in rows:
        if name not in values:
            continue
        seen = True
        values[name] = _block_value(text)
    if not seen or all(v is None for v in values.values()):
        return None
    return values


def _block_value(text):
    """'23.5 %' -> 23.5; 'no sensor' or an empty field -> None."""
    text = text.strip()
    if not text or text.lower().startswith("no "):
        return None
    try:
        return float(text.split()[0])
    except (ValueError, IndexError):
        return None


def _parse_soil_line(line):
    """Older bridge: 'SOIL,<m>,<t>,<ec>,<ph>,<n>,<p>,<k>' -> dict.

    Kept so a Nano still running an older sketch keeps feeding the API. Raw
    registers are scaled here. Returns None for anything that is not a sample
    (SOIL,BOOT / SOIL,SCAN / short or malformed lines).
    """
    parts = line.split(",")
    if len(parts) < 8 or parts[1] in ("ERR", "BOOT", "SCAN"):
        return None
    try:
        raw = [_num_or_none(x) for x in parts[1:8]]
    except ValueError:
        return None
    if all(v is None for v in raw):
        return None
    return {
        name: (None if v is None else round(v * scale, digits))
        for name, v, scale, digits in zip(
            SOIL_CHANNELS, raw, SOIL_SCALE, SOIL_ROUND)
    }


def _parse_air_line(line):
    """'AIR,mq135=512,mq_d0=1,fc22=300' -> {'mq135': 512, 'mq_d0': 1, 'fc22': 300}.

    fc22 is optional (older bridge firmware omits it); anything malformed
    or out of range rejects the whole line.
    """
    if not line.startswith("AIR,"):
        return None
    fields = {}
    for part in line[4:].split(","):
        key, _, value = part.partition("=")
        fields[key.strip()] = value.strip()
    try:
        raw = int(fields["mq135"])
        d0 = int(fields["mq_d0"])
        fc22 = int(fields["fc22"]) if "fc22" in fields else None
    except (KeyError, TypeError, ValueError):
        return None
    if not (0 <= raw <= 1023 and d0 in (0, 1)):
        return None
    if fc22 is not None and not (0 <= fc22 <= 1023):
        return None
    values = {"mq135": raw, "mq_d0": d0}
    if fc22 is not None:
        values["fc22"] = fc22
    return values


def _store_air_values(values):
    global _nano_air_value, _nano_air_at
    with _nano_lock:
        _nano_air_value = values
        _nano_air_at = time.monotonic()


def _report_soil_error(reason):
    """Log a probe-side failure, and count "zero" as a live link."""
    global _nano_warn_at, _nano_link_at
    if reason == "zero":
        # A valid frame with all-zero nutrients: the link is fine, the probe
        # just has nothing to report.
        _nano_link_at = time.monotonic()
    if time.monotonic() - _nano_warn_at > 300:
        print(f"[sensors] soil bridge: probe {reason}")
        _nano_warn_at = time.monotonic()


def _store_soil_values(values):
    global _nano_value, _nano_absent, _nano_at, _nano_link_at
    with _nano_lock:
        _nano_value = values
        _nano_absent = {n for n, v in values.items() if v is None}
        _nano_at = time.monotonic()
        _nano_link_at = _nano_at


def _store_soil_block(header, rows):
    """Finish one list block the bridge has just closed."""
    if header is None:
        return
    if header.startswith(SOIL_ERROR_HEADER):
        _report_soil_error(dict(rows).get("reason", "error"))
        return
    values = _parse_soil_block(rows)
    if values is not None:
        _store_soil_values(values)


def _nano_loop():
    """Read the Arduino soil bridge: one list block every ~1 s."""
    global _nano_value, _nano_absent, _nano_at, _nano_warn_at, _nano_link_at
    while not _nano_stop:
        try:
            import serial
            with serial.Serial(NANO_PORT, NANO_BAUD, timeout=1) as port:
                port.reset_input_buffer()
                print(f"[sensors] soil bridge connected on {NANO_PORT}")
                header, rows = None, []
                while not _nano_stop:
                    line = port.readline().decode("ascii", "replace").strip()
                    if not line:
                        continue

                    if (line.startswith(SOIL_SAMPLE_HEADER)
                            or line.startswith(SOIL_ERROR_HEADER)):
                        _store_soil_block(header, rows)
                        header, rows = line, []
                    elif set(line) == {"-"}:
                        # the divider closes the block
                        _store_soil_block(header, rows)
                        header, rows = None, []
                    elif line.startswith("SOIL,"):
                        # older sketch: one comma-separated line per sample
                        _store_soil_block(header, rows)
                        header, rows = None, []
                        parts = line.split(",")
                        if len(parts) > 1 and parts[1] == "ERR":
                            _report_soil_error(
                                parts[2] if len(parts) > 2 else "error")
                        else:
                            values = _parse_soil_line(line)
                            if values is not None:
                                _store_soil_values(values)
                    elif line.startswith("AIR,"):
                        # optional MQ135-on-Nano analog reading (see MQ_BACKEND)
                        values = _parse_air_line(line)
                        if values is not None:
                            _store_air_values(values)
                    elif header and ":" in line:
                        name, _, value = line.partition(":")
                        rows.append((name.strip(), value.strip()))
        except Exception as e:
            if time.monotonic() - _nano_warn_at > 300:
                print(f"[sensors] soil bridge unavailable on {NANO_PORT} ({e})")
                _nano_warn_at = time.monotonic()
            time.sleep(30.0)


def _ensure_nano_loop():
    global _nano_started
    with _nano_lock:
        if not _nano_started:
            _nano_started = True
            threading.Thread(target=_nano_loop, name="soil-bridge", daemon=True).start()


def _read_nano():
    """Latest reading pushed by the bridge, or None while it is silent."""
    _ensure_nano_loop()
    with _nano_lock:
        if _nano_value is not None and time.monotonic() - _nano_at < 10.0:
            return _nano_value
    return None


def _nano_air_latest():
    """Latest MQ135-on-Nano reading, or None while the bridge is silent."""
    _ensure_nano_loop()
    with _nano_lock:
        if _nano_air_value is not None and time.monotonic() - _nano_air_at < 10.0:
            return dict(_nano_air_value)
    return None


def _rs485_driver():
    """Direction pin for the MAX485. RE/DE are tied: HIGH = transmit."""
    global _rs485_de, _rs485_de_failed
    if _rs485_de is not None or _rs485_de_failed:
        return _rs485_de
    try:
        from gpiozero import DigitalOutputDevice
        _rs485_de = DigitalOutputDevice(RS485_DE_PIN, initial_value=False)
    except Exception as e:
        _rs485_de_failed = True
        print(f"[sensors] RS485 direction pin GPIO{RS485_DE_PIN} unavailable ({e}); probe disabled")
    return _rs485_de


def _get_hw(name, factory, retry=30.0):
    """Open a device once, retrying occasionally if it was not present."""
    with _hw_lock:
        if name in _hw:
            return _hw[name]
        last = _failed_at.get(name)
        if last is not None and time.monotonic() - last < retry:
            return None
    try:
        obj = factory()
    except Exception as e:
        with _hw_lock:
            _failed_at[name] = time.monotonic()
        print(f"[sensors] {name} unavailable ({e}); reporting no data")
        return None
    with _hw_lock:
        _hw[name] = obj
    return obj


def _make_dht():
    import adafruit_dht
    import board
    return adafruit_dht.DHT11(getattr(board, f"D{DHT_PIN}"))


def _make_mq135_d0():
    from gpiozero import DigitalInputDevice
    return DigitalInputDevice(MQ135_D0_PIN, pull_up=None, active_state=True)


def _make_ads():
    import adafruit_ads1x15.ads1115 as ADS
    import board
    import busio
    return ADS.ADS1115(busio.I2C(board.SCL, board.SDA), address=ADS_ADDRESS)


def _dht_loop():
    """Read the DHT11 in the background so a missing/busy sensor cannot hang the API."""
    global _dht_at, _dht_value
    while not _dht_stop:
        dev = _get_hw("dht11", _make_dht, retry=60.0)
        if dev is None:
            time.sleep(30.0)
            continue
        try:
            t, h = dev.temperature, dev.humidity
            if t is not None and h is not None:
                with _dht_lock:
                    _dht_at = time.monotonic()
                    _dht_value = (round(float(t), 1), round(float(h), 1))
        except Exception:
            pass  # DHT11 checksum errors are normal; try again shortly
        time.sleep(2.5)


def _read_dht():
    """Latest DHT11 reading, or None until the background reader has one."""
    global _dht_started
    start = False
    with _dht_lock:
        if not _dht_started:
            _dht_started = True
            start = True
        if _dht_value is not None and time.monotonic() - _dht_at < 10.0:
            return _dht_value
    if start:
        # Import the Adafruit modules in the caller's thread first; importing
        # them inside the worker can trip Python's import-lock deadlock check.
        try:
            import adafruit_dht  # noqa: F401
            import board  # noqa: F401
        except Exception:
            pass
        threading.Thread(target=_dht_loop, name="dht11", daemon=True).start()
    return None


def _adc_voltage(channel):
    """Median voltage from an ADS1115 single-ended channel, or None."""
    adc = _get_hw("ads1115", _make_ads)
    if adc is None:
        return None
    with _adc_lock:
        try:
            if channel not in _adc_chans:
                from adafruit_ads1x15.analog_in import AnalogIn
                _adc_chans[channel] = AnalogIn(adc, channel)
            chan = _adc_chans[channel]
            values = []
            for _ in range(3):
                values.append(chan.voltage)
                time.sleep(0.01)
            return statistics.median(values)
        except Exception:
            return None


def _mq135_ppm():
    """Approximate CO2 ppm from the MQ135 datasheet curve, or None."""
    if MQ_BACKEND == "nano":
        air = _nano_air_latest()
        if air is None:
            return None
        v = air["mq135"] / 1023.0 * 5.0 * MQ_NANO_DIVIDER
    else:
        v = _adc_voltage(0)
        if v is None:
            return None
        v *= MQ135_DIVIDER
    if v <= 0 or v >= MQ135_VCC:
        return None
    rs = MQ135_RL * (MQ135_VCC - v) / v
    ratio = rs / MQ135_R0
    if ratio <= 0:
        return None
    return 116.6 * (ratio ** -2.77)


def _fc22_ppm():
    """Approximate CH4-equivalent ppm from the FC-22 datasheet curve, or None."""
    if FC22_BACKEND == "nano":
        air = _nano_air_latest()
        if air is None or "fc22" not in air:
            return None
        v = air["fc22"] / 1023.0 * 5.0 * FC22_NANO_DIVIDER
    else:
        v = _adc_voltage(FC22_CHANNEL)
        if v is None:
            return None
        v *= FC22_DIVIDER
    if v <= 0 or v >= FC22_VCC:
        return None
    rs = FC22_RL * (FC22_VCC - v) / v
    ratio = rs / FC22_R0
    if ratio <= 0:
        return None
    return FC22_A * (ratio ** FC22_B)


def _mq135_alert():
    if MQ_BACKEND == "nano":
        air = _nano_air_latest()
        if air is not None:
            return air["mq_d0"] == 0  # D0 is active-low, as on the Pi GPIO path
    dev = _get_hw("mq135_d0", _make_mq135_d0)
    if dev is None:
        return False
    try:
        return dev.value == 0  # D0 is active-low
    except Exception:
        return False


def _crc16(data):
    crc = 0xFFFF
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
    return crc


def _read_npk():
    """Read the NPK-RS probe (0x001E..0x0020 = N, P, K). Cached for 15 s.

    Returns None when the probe is not connected, or a dict whose moisture,
    temperature, ec and ph entries are None — this probe has no such channel.
    """
    global _npk_at, _npk_value, _npk_warn_at
    if NPK_BACKEND == "nano":
        return _read_nano()
    now = time.monotonic()
    with _npk_lock:
        if now - _npk_at < 15.0:
            return _npk_value
        _npk_at = now
        # Read Holding Registers 0x001E..0x0020 (N, P, K) — the NPK-RS map.
        request = bytes([NPK_ADDRESS, 0x03, 0x00, 0x1E, 0x00, 0x03])
        request += _crc16(request).to_bytes(2, "little")
        de = _rs485_driver()
        if de is None:
            _npk_value = None
            return None
        try:
            import serial
            with serial.Serial(NPK_PORT, NPK_BAUD, timeout=1) as port:
                port.reset_input_buffer()
                de.on()               # drive the bus
                port.write(request)
                port.flush()          # bytes handed to the UART
                time.sleep(0.002)     # last stop bit still shifting at 9600 baud
                de.off()              # release the bus before listening
                response = port.read(11)
        except Exception as e:
            if now - _npk_warn_at > 300:
                print(f"[sensors] NPK probe unavailable ({e})")
                _npk_warn_at = now
            _npk_value = None
            return None
        finally:
            try:
                de.off()              # never leave the driver enabled
            except Exception:
                pass
        if len(response) != 11:
            if now - _npk_warn_at > 300:
                seen = response.hex() or "no reply"
                print(f"[sensors] NPK probe silent ({len(response)} bytes: {seen}); "
                      "check A/B wiring, DE/RE and probe power")
                _npk_warn_at = now
            _npk_value = None
            return None
        if response[1] != 0x03 or response[2] != 6:
            if now - _npk_warn_at > 300:
                print(f"[sensors] NPK probe framing error ({response.hex()})")
                _npk_warn_at = now
            _npk_value = None
            return None
        if _crc16(response[:-2]) != int.from_bytes(response[-2:], "little"):
            if now - _npk_warn_at > 300:
                print(f"[sensors] NPK probe CRC error ({response.hex()})")
                _npk_warn_at = now
            _npk_value = None
            return None
        n, p, k = (
            int.from_bytes(response[i:i + 2], "big") for i in range(3, 9, 2)
        )
        # This probe has no moisture/temperature/EC/pH channel: report null
        # rather than reading values from registers it does not implement.
        _npk_value = {
            "moisture": None,
            "temperature": None,
            "ec": None,
            "ph": None,
            "n": float(n),
            "p": float(p),
            "k": float(k),
        }
        return _npk_value


# Channels no installed sensor can measure. nh3/o2/soilO2 have no hardware at
# all. Which soil channels exist depends on the probe: the NPK-RS has no
# moisture/temperature/EC/pH channel, so the bridge sends an empty field and we
# report that channel as "no sensor" rather than as a wiring fault.
NO_SENSOR = ("nh3", "o2", "soilO2")
# Channels that should be real when the wiring is complete.
MEASURED = ("airTemp", "rh", "co2", "gas", "soilTemp", "moist", "ph", "ec",
            "n", "p", "k")


def _absent_soil():
    """Soil channels the fitted probe has no sensor for (bridge wire names)."""
    if NPK_BACKEND == "nano":
        with _nano_lock:
            return set(_nano_absent)
    # GPIO-UART path only ever asks for 0x001E..0x0020.
    return {"moisture", "temperature", "ec", "ph"}


def read_all():
    """One sample. Every unreadable channel is None — never a made-up value."""
    r = {k: None for k in MEASURED}

    climate = _read_dht()
    if climate:
        r["airTemp"], r["rh"] = climate

    air_ppm = _mq135_ppm()
    if air_ppm is not None:
        r["co2"] = round(float(air_ppm), 0)

    gas_ppm = _fc22_ppm()
    if gas_ppm is not None:
        r["gas"] = round(float(gas_ppm), 1)

    npk = _read_npk()
    if npk:
        # The probe fills only the channels it actually has; the rest stay null
        # because this hardware has no sensor for them.
        for src, dst in SOIL_TO_READING:
            if npk.get(src) is not None:
                r[dst] = npk[src]

    # Extra live MQ135 values for the API; the logger ignores unknown fields.
    r["airPpm"] = round(air_ppm, 0) if air_ppm is not None else None
    r["airAlert"] = _mq135_alert()

    absent = _absent_soil()
    not_measured = list(NO_SENSOR) + [dst for src, dst in SOIL_TO_READING
                                      if src in absent]
    missing = sorted(k for k in MEASURED
                     if r[k] is None and k not in not_measured)
    r["_meta"] = {
        "missing_channels": missing,
        "not_measured_channels": not_measured,
        "soil_probe_connected": bool(npk)
            or (NPK_BACKEND == "nano" and _nano_link_ok()),
        "dht11_connected": climate is not None,
        "mq135_analog_connected": air_ppm is not None,
        "fc22_analog_connected": gas_ppm is not None,
    }
    return r


def close():
    global _dht_stop, _nano_stop
    _dht_stop = True
    _nano_stop = True
    for name in ("dht11", "mq135_d0"):
        dev = _hw.get(name)
        if dev is None:
            continue
        try:
            dev.exit()
        except Exception:
            try:
                dev.close()
            except Exception:
                pass
    if _rs485_de is not None:
        try:
            _rs485_de.off()
        except Exception:
            pass
        try:
            _rs485_de.close()
        except Exception:
            pass
