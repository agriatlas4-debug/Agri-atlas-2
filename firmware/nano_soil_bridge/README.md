# Nano soil bridge

Fallback when no USB-RS485 dongle is available: an Arduino Nano owns the
RS485 side and the Pi just reads plain text over USB.

```
7-in-1 probe ──A/B── HW-97 ──TTL── Nano ──USB── Pi (/dev/serial/by-id/…)
                                  D8 = RO
                                  D9 = DI
                                  D6 = RE   (active low)
                                  D7 = DE   (active high)
```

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

`RE` and `DE` are driven **separately** here; tying them together and using a
single pin also works (set `PIN_RE` and `PIN_DE` to the same pin). A floating
`RE` reads as high, which disables the receiver — the probe then answers into
nothing and the Pi only ever sees `timeout`.

The probe itself needs 5–12 V on its own power pair, with its ground tied to
the Nano's ground. Without that it stays silent no matter what the Pi does.

## Flash

Arduino IDE → open `nano_soil_bridge.ino` → board *Arduino Nano* → correct
processor (old bootloader on most clones) → Upload. Then open the serial
monitor at **115200**; you should see one line every 2 s:

```
SOIL,75.7,16.5,1.80,5.85,36,104,110
SOIL,ERR,timeout
```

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

`soil_probe_connected` turns `true` once a valid frame arrives. If the Nano
prints `SOIL,ERR,...`, the Pi log mirrors it as
`[sensors] soil bridge: probe <reason>` — `timeout` means the probe never
answered (power/A-B), `crc`/`framing` mean it answered but garbled, and
`zero` means it answered with a valid frame whose seven registers are all 0
(sensor head unpowered or dead). An all-zero frame is deliberately *not*
accepted as a measurement.

## Inspecting the probe's register map

Jumper **A0 to GND** and reset the Nano: it sweeps holding (`0x03`) and input
(`0x04`) registers `0x00..0x1F`, printing every register that answers.

```
SOIL,SCAN,begin
SOIL,SCAN,fn=0x3 reg=0 val=0
…
SOIL,SCAN,end,hits=20
```

Leave A0 floating for normal operation. A probe that answers the sweep but
returns 0 in the measurement registers (`0x00..0x06`) has a working MCU and
transceiver but no live sensing element.

The port name may be `/dev/ttyACM0` on boards with a native USB MCU. Check
with `ls /dev/tty{USB,ACM}*` after plugging in.
