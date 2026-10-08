"""
Sensor layer for the Raspberry Pi.
Each reader returns a float or None. If the hardware library is missing (or
AGRI_SIMULATE=1), a built-in simulator is used so the server still runs.

Suggested hardware (edit the read_* functions to match yours):
  Air temp / RH ........ BME280 (I2C)            -> adafruit-circuitpython-bme280
  CO2 .................. SCD30 / SCD41 (I2C)     -> adafruit-circuitpython-scd30
  Air O2 ............... Grove O2 / DFRobot O2   -> I2C or ADS1115 analog
  NH3, CO/CH4 .......... MQ-137, MQ-7 / MQ-4     -> ADS1115 analog (calibrate R0!)
  Soil temp (4 cm) ..... DS18B20 (1-wire)        -> /sys/bus/w1/devices
  Soil moisture, EC, pH,
  N, P, K .............. 7-in-1 RS485 soil probe -> minimalmodbus (USB-RS485)
  Soil O2 .............. Apogee SO-110 or similar -> ADS1115 analog
"""
import glob, math, os, random, time

SIMULATE = os.environ.get("AGRI_SIMULATE", "0") == "1"
_hw = {}


def _try(name, fn):
    if SIMULATE:
        return None
    try:
        if name not in _hw:
            _hw[name] = fn()
        return _hw[name]
    except Exception as e:  # hardware missing -> simulator
        print(f"[sensors] {name} unavailable ({e}); using simulator")
        _hw[name] = None
        return None


def _bme():
    import board, adafruit_bme280.basic as b
    return b.Adafruit_BME280_I2C(board.I2C(), address=0x76)


def _scd():
    import board, adafruit_scd30
    return adafruit_scd30.SCD30(board.I2C())


def _soil_probe():
    import minimalmodbus
    inst = minimalmodbus.Instrument(os.environ.get("AGRI_RS485", "/dev/ttyUSB0"), 1)
    inst.serial.baudrate = 4800; inst.serial.timeout = 1
    return inst


def _ds18b20():
    paths = glob.glob("/sys/bus/w1/devices/28-*/w1_slave")
    if not paths:
        raise RuntimeError("no DS18B20 found")
    return paths[0]


# ---------------- simulator (Kinigi-like values with a daily cycle) ----------------
_sim = {}


def _simval(key, base, amp, noise, phase=9):
    h = time.localtime().tm_hour + time.localtime().tm_min / 60
    v = base + amp * math.sin(2 * math.pi * (h - phase) / 24) + random.gauss(0, noise)
    prev = _sim.get(key, v); v = prev + (v - prev) * 0.3; _sim[key] = v
    return round(v, 2)


def read_all():
    r = {}
    bme = _try("bme280", _bme)
    if bme:
        r["airTemp"], r["rh"] = round(bme.temperature, 2), round(bme.relative_humidity, 1)
    else:
        r["airTemp"], r["rh"] = _simval("airTemp", 17.5, 3, .1), _simval("rh", 70, -6, .4)
    scd = _try("scd30", _scd)
    r["co2"] = round(scd.CO2, 0) if scd and scd.data_available else _simval("co2", 900, -200, 5)
    r["o2"] = _simval("o2", 20.6, 0, .02)              # TODO: replace with your O2 sensor
    r["nh3"] = max(0, _simval("nh3", .3, 0, .02))      # TODO: MQ-137 via ADS1115 (needs calibration)
    r["gas"] = 0.0                                     # TODO: MQ-7 / MQ-4 via ADS1115
    w1 = _try("ds18b20", _ds18b20)
    if w1:
        raw = open(w1).read(); r["soilTemp"] = round(int(raw.split("t=")[-1]) / 1000, 2)
    else:
        r["soilTemp"] = _simval("soilTemp", 15, 1.5, .05, phase=12)
    probe = _try("soil_probe", _soil_probe)
    if probe:  # register map of common 7-in-1 probes; check your datasheet
        r["moist"] = probe.read_register(0x12, 1)     # % (convert to % field capacity for your soil)
        r["ph"] = probe.read_register(0x06, 2)
        r["ec"] = probe.read_register(0x15, 0) / 1000  # uS/cm -> mS/cm
        r["n"], r["p"], r["k"] = probe.read_register(0x1E), probe.read_register(0x1F), probe.read_register(0x20)
    else:
        r["moist"] = _simval("moist", 77, -2, .2); r["ph"] = _simval("ph", 5.85, 0, .01)
        r["ec"] = _simval("ec", 1.8, 0, .01)
        r["n"], r["p"], r["k"] = _simval("n", 36, 0, .5), _simval("p", 104, 0, .5), _simval("k", 110, 0, .5)
    r["soilO2"] = _simval("soilO2", 18, 0, .1)        # TODO: soil O2 sensor
    return r
