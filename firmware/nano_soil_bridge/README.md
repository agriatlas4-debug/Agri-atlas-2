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

The probe is labelled **12–24 V DC** (the second label says 9–24 V) and needs
that on its own power pair, with its ground tied to the Nano's ground. Without
it the probe stays silent no matter what the Pi does. Its ground must be common
with the Nano's, otherwise the RS485 pair has no reference.

This model measures **nitrogen, phosphorus and potassium only** — there is no
moisture, temperature, EC or pH channel in it, so those four are reported as
null rather than read from registers the probe does not implement.

## Flash

Arduino IDE → open `nano_soil_bridge.ino` → board *Arduino Nano* → correct
processor (old bootloader on most clones) → Upload. Then open the serial
monitor at **115200**; you should see one line every 2 s:

```
SOIL,,,,36,104,110          N, P, K in mg/kg (registers 0x001E..0x0020)
SOIL,ERR,zero,n=0,p=0,k=0   valid frame, no nutrients to report
SOIL,ERR,timeout            probe never answered
```

The first three fields after `SOIL,` are empty on purpose: this probe has no
moisture / temperature / EC / pH channel, and the Pi maps empty fields to
`null`.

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
`zero` means it answered with a valid frame but N, P and K are all 0. Nutrients
are never all zero in real soil, so an all-zero frame is deliberately *not*
accepted as a measurement — it means the probe is out of soil, or its sensing
element is dead. `soil_probe_connected` still turns `true` for a zero frame, so
you can tell a live link with nothing to measure from broken wiring.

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

Leave A0 floating for normal operation. A probe that answers the sweep but
returns 0 in `0x001E..0x0020` has a working MCU and transceiver but no live
sensing element (or is sitting in air).

The port name may be `/dev/ttyACM0` on boards with a native USB MCU. Check
with `ls /dev/tty{USB,ACM}*` after plugging in.
