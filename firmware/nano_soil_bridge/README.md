# Nano soil bridge

Fallback when no USB-RS485 dongle is available: an Arduino Nano owns the
RS485 side and the Pi just reads plain text over USB.

```
7-in-1 probe ──A/B── HW-97 ──TTL── Nano ──USB── Pi (/dev/ttyUSB0)
                                  D2 = RO
                                  D3 = DI
                                  D4 = RE + DE (tied)
```

The Nano is 5 V logic, so `DI` and `RO` connect directly — no series
resistor or divider, and no GPIO pin conflicts on the Pi.

## Wiring

| Nano | HW-97 | Note |
|---|---|---|
| D2 | RO | receiver output |
| D3 | DI | driver input |
| D4 | RE + DE | jumper them together on the module |
| 5V | VCC | |
| GND | GND | common with the probe supply |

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
answered (power/A-B), `crc`/`framing` mean it answered but garbled.

The port name may be `/dev/ttyACM0` on boards with a native USB MCU. Check
with `ls /dev/tty{USB,ACM}*` after plugging in.
