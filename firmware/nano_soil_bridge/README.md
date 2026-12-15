# Nano soil bridge

Fallback when no USB-RS485 dongle is available: an Arduino Nano owns the
RS485 side and the Pi just reads plain text over USB.

```
NPK probe (JXBS-3001-NPK-RS) ──A/B── HW-97 ──TTL── Nano ──USB── Pi
                                  D8 = RO
                                  D9 = DI
                                  D6 = RE   (active low)
                                  D7 = DE   (active high)
```

The same bridge works with a **JXBS-3001-TR-RS** ("7-in-1") probe; the firmware
detects which one is attached at boot (see *Two probe maps* below).

The Nano is 5 V logic, so `DI` and `RO` connect directly — no series
resistor or divider, and no GPIO pin conflicts on the Pi.

## Wiring

| Nano | HW-97 | Note |
|---|---|---|
| D8 | RO | receiver output → Nano RX |
| D9 | DI | Nano TX → driver input |
| D6 | RE | active **low**: low = receiver on |
| D7 | DE | active **high**: high = driver on |
| 5V | VCC | |
| GND | GND | common with the probe supply |

Optional MQ135 + FC-22 air sensors on the same Nano (Pi env
`AGRI_MQ_BACKEND=nano` / `AGRI_FC22_BACKEND=nano`): MQ135 VCC → 5V, GND →
common GND, **A0 → Nano A2**, D0 → Nano D2; FC-22 VCC → 5V, GND → common
GND, **AOUT → Nano A3**. The Nano ADC accepts 0–5V, so these paths need
**no voltage divider** (unlike the ADS1115 paths). The firmware prints
`AIR,mq135=<0-1023>,mq_d0=<0|1>,fc22=<0-1023>` after every soil block;
older Pi code ignores the line. A0/A1 stay reserved for the boot jumpers
(`PIN_SCAN`/`PIN_NPK`).

`RE` and `DE` are driven **separately** here; tying them together and using a
single pin also works (set `PIN_RE` and `PIN_DE` to the same pin). A floating
`RE` reads as high, which disables the receiver — the probe then answers into
nothing and the Pi only ever sees `timeout`.

The probe is labelled **12–24 V DC** (the second label says 9–24 V) and needs
that on its own power pair, with its ground tied to the Nano's ground. Without
it the probe stays silent no matter what the Pi does. Its ground must be common
with the Nano's, otherwise the RS485 pair has no reference.

This model measures **nitrogen, phosphorus and potassium only** — there is no
moisture, temperature, EC or pH channel in it, so those four are reported as
null rather than read from registers the probe does not implement.

## Two probe maps

The firmware asks for the 7-in-1 block first and only keeps the answer if it
looks like real telemetry (moisture ≤ 100 %, temperature −40..100 °C, EC
≤ 20000 µS/cm, pH ≤ 14.0, and not all-zero). Otherwise it uses the NPK-RS
block. Which map was chosen is printed once at boot:

```
SOIL,BOOT,map=npk,baud=9600,slave=1        NPK-RS: 0x001E..0x0020 = N, P, K (mg/kg)
SOIL,BOOT,map=7in1,baud=9600,slave=1       TR-RS:  0x0000..0x0006 = moisture,
                                           temperature, EC, pH, N, P, K (raw)
```

The line also carries the probe baud and slave address the sketch is using, so
a board that was not actually reflashed is visible at a glance — the classic
failure is the USB monitor speed (115200) pasted into `BAUD`, which is the
RS485 pair's speed and must stay at 9600 for a JXBS probe. The sketch now
refuses to compile `BAUD` above 19200.

The bridge prints engineering units: it applies the 0.1 scalings for moisture,
temperature and pH itself, so `pi/sensors.py` stores the numbers as they arrive.
Temperature is printed as a signed tenth, so sub-zero soil reads `-5.0 C` rather
than 6548.6.

Jumper **A1 to GND** to skip autodetection and force the NPK-RS map.

## Flash

Arduino IDE → open `nano_soil_bridge.ino` → board *Arduino Nano* → correct
processor (old bootloader on most clones) → Upload. Then open the serial
monitor at **115200**. You should see one list block per second, closed by a
divider:

```
SOIL,BOOT,map=npk,baud=9600,slave=1   link in use, printed once at boot
----------------------------------------
SOIL sample
  moisture    : no sensor
  temperature : no sensor
  ec          : no sensor
  ph          : no sensor
  n           : 36 mg/kg
  p           : 104 mg/kg
  k           : 110 mg/kg
----------------------------------------
```

On the **7-in-1** map the same block carries the channels the probe does have,
already in engineering units:

```
SOIL sample
  moisture    : 23.5 %
  temperature : 21.8 C
  ec          : 1450 uS/cm
  ph          : 6.8
  n           : 36 mg/kg
  p           : 104 mg/kg
  k           : 110 mg/kg
----------------------------------------
```

When the probe cannot be read, the block carries the reason instead of values:

```
SOIL error
  reason      : silent
  got         : 1
  rx          : 00
----------------------------------------
```

`reason : zero` is the one failure whose numbers are real — the probe answered
and every register was 0 — so it also shows the nutrients:

```
SOIL error
  reason      : zero
  got         : 11
  rx          : 01
  n           : 0 mg/kg
  p           : 0 mg/kg
  k           : 0 mg/kg
----------------------------------------
```

Keys are exactly the seven channel names plus `reason`, `got` and `rx`, each
line is `<two spaces><name><pad>: <value>`, and a line of dashes closes the
block. `pi/sensors.py` parses that; it also still accepts the older
comma-separated line, so a Nano that has not been reflashed keeps working.

A channel the fitted probe does not have reads `no sensor`, which the Pi maps
to `null`, so the dashboard shows "No data" instead of a made-up value.

## Point the Pi at it

```ini
# /etc/systemd/system/agri-atlas-2.service
Environment=AGRI_NPK_BACKEND=nano
Environment=AGRI_NANO_PORT=/dev/ttyUSB0
```

```bash
sudo systemctl daemon-reload && sudo systemctl restart agri-atlas-2
curl -s localhost:8000/api/readings | python3 -m json.tool | grep -E 'probe|simulated'
```

`soil_probe_connected` turns `true` once a valid block arrives. If the Nano
prints `SOIL error`, the Pi log mirrors it as
`[sensors] soil bridge: probe <reason>`. The block also carries `got` (bytes
received) and `rx` (first byte received, hex), which is how the two failures
that look alike are told apart:

| reason | got / rx | meaning |
|---|---|---|
| `timeout` | `0 / 00` | nothing on the wire: no power, RE stuck high, A/B open |
| `silent` | `1 / 00` | probe said nothing; the lone 0x00 is the receiver-enable transient |
| `short` | `1..n-1 / ..` | a partial frame was seen — bus contention or a fast probe |
| `address` | `want / ..` | a reply arrived from a different slave address |
| `framing` | `want / ..` | bytes arrived but not as Modbus — usually **A and B swapped** |
| `crc` | `want / ..` | whole frame arrived but corrupt — baud, termination or noise |
| `zero` | `want / ..` | link is fine, every value is 0: out of soil, or a dead sensing element |

`silent` and `timeout` are the same fault electrically: the probe never
answered. `framing` is the one to look for right after swapping A and B — if
`silent` becomes `framing`, the pair was the problem all along.

`zero` means it answered with a valid frame but every value is 0. Nutrients are
never all zero in real soil, so an all-zero frame is deliberately *not* accepted
as a measurement — it means the probe is out of soil, or its sensing element is
dead. `soil_probe_connected` still turns `true` for a zero frame, so you can
tell a live link with nothing to measure from broken wiring.

## Inspecting the probe's register map

Jumper **A0 to GND** and reset the Nano: it sweeps holding (`0x03`) and input
(`0x04`) registers `0x0000..0x0030`, `0x001E..0x0020` and the JXCT config
registers `0x0100..0x0101`, printing every register that answers.

```
SOIL,SCAN,begin
SOIL,SCAN,fn=0x3 reg=0 val=0
…
SOIL,SCAN,end,hits=20
```

It then sweeps the **link settings** — baud 4800/9600/19200/38400 × slave
1/2/3/247 × both function codes × both register blocks — and prints whatever
answers. On a silent probe each request costs the 300 ms timeout, so the two
sweeps together take about a minute; they finish much faster once it answers.

```
SOIL,SCAN,link,begin
SOIL,SCAN,link,baud=9600,slave=1,fn=0x3,map=npk,n=36,p=104,k=110
SOIL,SCAN,link,end,hits=2
```

`hits=0` on both sweeps means the probe never answered at any setting: that is
power, ground or the A/B pair — not a register-map problem. A hit at a baud
other than 9600 means the probe was reconfigured; change `BAUD` in the sketch.

Both sweeps can also be run **on demand without a jumper** — send `SCAN` (or
`LINK`) over the USB serial port at 115200:

```bash
sudo systemctl stop agri-atlas-2
python3 -c "import serial,time; p=serial.Serial('/dev/ttyUSB0',115200,timeout=1); \
time.sleep(2); p.write(b'SCAN\n'); print(p.read(400).decode())"
sudo systemctl start agri-atlas-2
```

`MAP` prints the detected map. `PINS` prints what the Nano sees on D6/D7/D8,
A0/A1 and the detected map — it shows a receiver left off, a bus stuck in break,
or a jumper in place. `RESET` restarts the sketch over serial, which re-reads
the A0/A1 jumpers and re-runs the map autodetect — no need to unplug the board
or press the button. Commands are ignored unless sent, so the Pi can keep the
port open.

`PINS` cannot see whether a wire actually reaches the HW-97; it only reports the
levels on the Nano side. Use continuity for that (see *Wiring* above).

Leave A0 floating for normal operation. A probe that answers the sweep but
returns 0 in `0x001E..0x0020` has a working MCU and transceiver but no live
sensing element (or is sitting in air).

This sweep is also the quickest way to identify a probe you are not sure about:
a 7-in-1 answers `0x0000..0x0006` with plausible values, an NPK-RS answers only
`0x001E..0x0020`.

The port name may be `/dev/ttyACM0` on boards with a native USB MCU. Check
with `ls /dev/tty{USB,ACM}*` after plugging in.
