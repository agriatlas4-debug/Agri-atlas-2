/*
 * Agri-Atlas soil bridge — Arduino Nano + HW-97 (MAX485) -> USB serial
 *
 *   Nano            HW-97             RS485 soil probe
 *   D8   <---------- RO
 *   D9   ----------> DI
 *   D6   ----------> RE   (active LOW:  LOW = receiver on)
 *   D7   ----------> DE   (active HIGH: HIGH = driver on)
 *   5V   ----------> VCC
 *   GND  ----------> GND ------------ probe GND
 *                    A / B ---------- probe RS485 pair
 *
 * Optional MQ135 air sensor on the same Nano (Pi: AGRI_MQ_BACKEND=nano):
 *   MQ135 VCC (5V) -> 5V, GND -> common GND, A0 -> Nano A2, D0 -> Nano D2.
 *   The Nano ADC accepts 0-5V, so NO divider is used on this path (unlike
 *   the ADS1115 path on the Pi). A0/A1 stay reserved for the boot jumpers.
 * Optional FC-22 gas sensor likewise (Pi: AGRI_FC22_BACKEND=nano):
 *   FC-22 VCC (5V) -> 5V, GND -> common GND, AOUT -> Nano A3 (direct).
 *
 * The probe is labelled 12-24 V DC and must have its own supply; its ground
 * must be common with the Nano. Two maps are supported, detected at boot:
 *
 *   JXBS-3001-NPK-RS   nitrogen, phosphorus, potassium ONLY
 *                      => 0x001E..0x0020 (mg/kg). No moisture, temperature,
 *                         EC or pH channel: those fields stay empty.
 *   JXBS-3001-TR-RS    "7-in-1": moisture, temperature, EC, pH, N, P, K
 *                      => 0x0000..0x0006, raw register values (the Pi applies
 *                         the 0.1 scalings).
 *
 * Wire it, then open the serial monitor at 115200 baud. Jumper A1 to GND to
 * force the NPK-RS map if autodetection ever guesses wrong; jumper A0 to GND
 * to sweep the register map and then every baud/address combination at boot.
 *
 * Output: one list block per second, closed by a divider:
 *
 *   ----------------------------------------
 *   SOIL sample
 *     moisture    : no sensor
 *     temperature : no sensor
 *     ec          : no sensor
 *     ph          : no sensor
 *     n           : 36 mg/kg
 *     p           : 104 mg/kg
 *     k           : 110 mg/kg
 *   ----------------------------------------
 *
 * When the probe cannot be read the same block carries the reason instead:
 *
 *   SOIL error
 *     reason      : silent
 *     got         : 1
 *     rx          : 00
 *
 * A "zero" frame is the one failure whose values are real — the probe answered
 * and every register was 0 — so n/p/k are printed after the reason.
 *
 *     reason = timeout | silent | short | address | framing | crc | zero
 *     got/rx = bytes received and first byte, so a probe that says nothing
 *     ("silent") is distinguishable from one answering rubbish ("crc").
 *
 *   SOIL,BOOT,map=npk,baud=9600,slave=1   map/link chosen at boot
 *   SOIL,SCAN,...                         only when A0 is jumpered to GND
 *
 * A channel the fitted probe does not have reads "no sensor", which
 * pi/sensors.py turns into null (AGRI_NPK_BACKEND=nano) so the dashboard shows
 * "No data" instead of a made-up number.
 */

#include <SoftwareSerial.h>
#include <avr/wdt.h>

#define PIN_RO   8
#define PIN_DI   9
#define PIN_RE   6
#define PIN_DE   7
#define PIN_LED  13
#define PIN_MQ_A0  A2   /* MQ135 analog out (optional, direct 0-5V, no divider) */
#define PIN_MQ_D0  2    /* MQ135 digital threshold out (optional) */
#define PIN_FC22_A0 A3  /* FC-22 analog out (optional, direct 0-5V, no divider) */

const uint8_t  SLAVE   = 1;      // probe Modbus address
const uint32_t BAUD    = 9600;   // probe baud - RS485 side, NOT the USB monitor
const uint16_t SAMPLE  = 1000;   // ms between samples
const uint16_t TIMEOUT = 300;    // ms to wait for a reply

/* BAUD is the speed of the RS485 pair, set by rs485.begin(BAUD) in setup();
   Serial.begin(115200) is the USB monitor only. A JXBS probe documents
   2400/4800/9600, and SoftwareSerial cannot keep up above 19200 on a 16 MHz
   AVR, so a monitor speed copied into here leaves the probe unable to
   understand a single frame and every sample reports "silent"/"timeout". */
#if __cplusplus >= 201103L
static_assert(BAUD <= 19200,
              "BAUD is the RS485 probe speed, not the USB monitor speed: "
              "the JXBS probe uses 2400/4800/9600.");
#endif

/* Registers 0x00..0x1F are swept at boot only when A0 is jumpered to GND, so
   the probe's map can be inspected on demand without reflashing. A1 to GND
   skips autodetection and locks the NPK-RS map. */
#define PIN_SCAN  A0
#define PIN_NPK   A1

enum SoilMap { MAP_NPK, MAP_7IN1 };
SoilMap soilMap = MAP_NPK;

SoftwareSerial rs485(PIN_RO, PIN_DI);

uint16_t crc16(const uint8_t *buf, uint8_t len) {
  uint16_t crc = 0xFFFF;
  for (uint8_t i = 0; i < len; i++) {
    crc ^= buf[i];
    for (uint8_t b = 0; b < 8; b++)
      crc = (crc & 1) ? (crc >> 1) ^ 0xA001 : (crc >> 1);
  }
  return crc;
}

/* Last transfer, kept so the error line can say how much came back and what
   the first byte was. Without it a probe that is merely unplugged (nothing on
   the wire) looks the same as one that is answering rubbish. */
static size_t  lastGot = 0;
static uint8_t lastRx  = 0;

/* Sends an 8-byte Modbus request, returns the number of bytes read back. */
size_t xfer(const uint8_t *req, uint8_t *resp, size_t want) {
  while (rs485.available()) rs485.read();

  digitalWrite(PIN_RE, HIGH);          // receiver off while we talk (no echo)
  digitalWrite(PIN_DE, HIGH);          // drive the bus
  rs485.write(req, 8);
  rs485.flush();                       // wait for the last bit
  delay(2);                            // margin for the stop bit
  digitalWrite(PIN_DE, LOW);           // release the driver
  digitalWrite(PIN_RE, LOW);           // receiver back on (RE is active-low)

  rs485.setTimeout(TIMEOUT);
  lastGot = rs485.readBytes(resp, want);
  lastRx  = lastGot ? resp[0] : 0;
  return lastGot;
}

/* Reads `count` holding registers from `start` into v[].
   v[] is filled whenever the frame is valid, including when the values are 0. */
bool readBlockFrom(uint8_t slave, uint8_t fn, uint16_t start, uint8_t count,
                   uint16_t *v, const char **err) {
  uint8_t req[8] = { slave, fn, (uint8_t)(start >> 8), (uint8_t)start,
                     0x00, count, 0, 0 };
  uint16_t crc = crc16(req, 6);
  req[6] = crc & 0xFF;
  req[7] = crc >> 8;

  const size_t want = 5 + 2 * (size_t)count;
  uint8_t resp[5 + 2 * 7];
  size_t got = xfer(req, resp, want);
  if (got == 0)  { *err = "timeout"; return false; }
  /* A single 0x00 is not a frame: it is the receiver-enable transient while
     RO is still high-Z, i.e. the probe said nothing at all. Reporting it as
     "short" hid that, because it looked like a truncated reply. */
  if (got == 1 && resp[0] == 0x00) { *err = "silent"; return false; }
  if (got != want) { *err = "short"; return false; }
  if (resp[0] != slave) { *err = "address"; return false; }
  if (resp[1] != fn || resp[2] != 2 * count) { *err = "framing"; return false; }

  uint16_t wantCrc = crc16(resp, want - 2);
  uint16_t haveCrc = (uint16_t)resp[want - 2] | ((uint16_t)resp[want - 1] << 8);
  if (wantCrc != haveCrc) { *err = "crc"; return false; }

  for (uint8_t i = 0; i < count; i++)
    v[i] = ((uint16_t)resp[3 + i * 2] << 8) | resp[4 + i * 2];

  return true;
}

bool readBlock(uint16_t start, uint8_t count, uint16_t *v, const char **err) {
  return readBlockFrom(SLAVE, 0x03, start, count, v, err);
}

/* True when a 7-in-1 frame looks like real soil telemetry rather than the
   NPK-only probe echoing zeros for registers it does not implement. */
bool plausible7in1(const uint16_t *v) {
  int16_t temp = (int16_t)v[1];                  // 0.1 °C, signed
  if (v[0] > 1000) return false;                 // 0.1 %RH -> max 100 %
  if (temp < -400 || temp > 1000) return false;  // -40 .. 100 °C
  if (v[2] > 20000) return false;                // µS/cm
  if (v[3] > 140) return false;                  // 0.1 pH -> max 14.0
  return (v[0] | v[1] | v[2] | v[3]) != 0;       // all-zero = not a 7-in-1
}

SoilMap detectSoilMap() {
  uint16_t v[7];
  const char *err = "";

  if (digitalRead(PIN_NPK) == LOW)
    return MAP_NPK;

  if (readBlock(0x0000, 7, v, &err) && plausible7in1(v))
    return MAP_7IN1;

  return MAP_NPK;
}

void setup() {
  pinMode(PIN_RE, OUTPUT);
  digitalWrite(PIN_RE, LOW);           // receiver enabled (RE is active-low)
  pinMode(PIN_DE, OUTPUT);
  digitalWrite(PIN_DE, LOW);           // driver off = listen
  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_SCAN, INPUT_PULLUP);
  pinMode(PIN_NPK, INPUT_PULLUP);
  pinMode(PIN_MQ_D0, INPUT_PULLUP);

  Serial.begin(115200);
  rs485.begin(BAUD);

  if (digitalRead(PIN_SCAN) == LOW) {   // A0 jumpered to GND = inspect the link
    scanRegisters();
    scanLink();
  }

  soilMap = detectSoilMap();
  Serial.print(F("SOIL,BOOT,map="));
  Serial.print(soilMap == MAP_7IN1 ? F("7in1") : F("npk"));
  Serial.print(F(",baud="));
  Serial.print(BAUD);
  Serial.print(F(",slave="));
  Serial.println(SLAVE);
}

/* Reads one full sample into v[0..6] using the selected map. For the NPK-RS
   map v[0..3] stay 0 and nothing is ever sent for them. */
bool readSample(uint16_t v[7], const char **err) {
  if (soilMap == MAP_7IN1) {
    if (!readBlock(0x0000, 7, v, err)) return false;
  } else {
    if (!readBlock(0x001E, 3, v + 4, err)) return false;
  }

  /* N, P and K are never all zero in real soil, and an ion-selective head
     reads 0 out of soil or when it is dead — so don't pass it on as a value. */
  if ((v[0] | v[1] | v[2] | v[3] | v[4] | v[5] | v[6]) == 0) {
    *err = "zero";
    return false;
  }

  return true;
}

/* ---- output: one list block per sample, closed by a divider ---------------
   pi/sensors.py keys on the "SOIL sample" / "SOIL error" headers and the
   closing divider, then reads "key: value" rows. It still understands the old
   comma-separated line as well, for a Nano that has not been reflashed. */

void divider() {
  Serial.println(F("----------------------------------------"));
}

/* "  <name><pad>: " so the value column lines up and the Pi can split on ':' */
void prettyLead(const char *name) {
  Serial.print(F("  "));
  Serial.print(name);
  uint8_t n = strlen(name);
  while (n++ < 12) Serial.print(' ');
  Serial.print(F(": "));
}

void prettyStr(const char *name, const char *val) {
  prettyLead(name);
  Serial.println(val);
}

void prettyInt(const char *name, long val, const char *unit) {
  prettyLead(name);
  Serial.print(val);
  if (unit && *unit) { Serial.print(' '); Serial.print(unit); }
  Serial.println();
}

/* val is a 0.1-scaled register: 218 -> "21.8" */
void prettyTenths(const char *name, long val, const char *unit) {
  prettyLead(name);
  if (val < 0) { Serial.print('-'); val = -val; }
  Serial.print(val / 10);
  Serial.print('.');
  Serial.print(val % 10);
  if (unit && *unit) { Serial.print(' '); Serial.print(unit); }
  Serial.println();
}

void prettyHex(const char *name, uint8_t val) {
  prettyLead(name);
  if (val < 0x10) Serial.print('0');
  Serial.println(val, HEX);
}

/* A channel the fitted probe does not have reads "no sensor", which is what the
   Pi turns into null (and the dashboard into "No data"). */
void prettySample(const uint16_t v[7]) {
  Serial.println(F("SOIL sample"));
  if (soilMap == MAP_NPK) {
    prettyStr("moisture", "no sensor");
    prettyStr("temperature", "no sensor");
    prettyStr("ec", "no sensor");
    prettyStr("ph", "no sensor");
    prettyInt("n", v[4], "mg/kg");
    prettyInt("p", v[5], "mg/kg");
    prettyInt("k", v[6], "mg/kg");
  } else {
    prettyTenths("moisture", v[0], "%");
    prettyTenths("temperature", (int16_t)v[1], "C");
    prettyInt("ec", v[2], "uS/cm");
    prettyTenths("ph", v[3], "");
    prettyInt("n", v[4], "mg/kg");
    prettyInt("p", v[5], "mg/kg");
    prettyInt("k", v[6], "mg/kg");
  }
  divider();
}

void prettyError(const char *reason, const uint16_t v[7]) {
  Serial.println(F("SOIL error"));
  prettyStr("reason", reason);
  prettyInt("got", lastGot, "");
  prettyHex("rx", lastRx);
  if (!strcmp(reason, "zero")) {
    /* The frame was valid and every value was 0: print the nutrients so it is
       obvious the probe answered, instead of looking like a dead link. */
    prettyInt("n", v[4], "mg/kg");
    prettyInt("p", v[5], "mg/kg");
    prettyInt("k", v[6], "mg/kg");
  }
  divider();
}

/* Optional MQ135 + FC-22 air readings on the same USB line:
   "AIR,mq135=<0-1023>,mq_d0=<0|1>,fc22=<0-1023>".
   The Pi only uses each value when its backend env is "nano"
   (AGRI_MQ_BACKEND / AGRI_FC22_BACKEND); otherwise it is ignored. */
uint16_t medianAnalog(uint8_t pin) {
  uint16_t samples[5];
  for (uint8_t i = 0; i < 5; i++) {
    samples[i] = (uint16_t)analogRead(pin);
    delay(10);
  }
  for (uint8_t i = 1; i < 5; i++) {           /* insertion sort: median of 5 */
    uint16_t v = samples[i];
    int8_t j = (int8_t)i - 1;
    while (j >= 0 && samples[j] > v) { samples[j + 1] = samples[j]; j--; }
    samples[j + 1] = v;
  }
  return samples[2];
}

void printAir() {
  Serial.print(F("AIR,mq135="));
  Serial.print(medianAnalog(PIN_MQ_A0));
  Serial.print(F(",mq_d0="));
  Serial.print(digitalRead(PIN_MQ_D0));
  Serial.print(F(",fc22="));
  Serial.println(medianAnalog(PIN_FC22_A0));
}

/* Sweeps a register range with both read function codes and prints every
   register the probe actually answers, so a non-standard map becomes visible. */
void scanRange(uint16_t aStart, uint16_t aEnd, uint8_t *hits) {
  const uint8_t fns[2] = { 0x03, 0x04 };

  for (uint8_t f = 0; f < 2; f++) {
    for (uint16_t a = aStart; a <= aEnd; a++) {
      uint8_t req[8] = { SLAVE, fns[f], (uint8_t)(a >> 8), (uint8_t)a, 0x00, 0x01, 0, 0 };
      uint16_t crc = crc16(req, 6);
      req[6] = crc & 0xFF;
      req[7] = crc >> 8;

      uint8_t resp[7];
      size_t got = xfer(req, resp, 7);
      /* Check the length before touching resp[5..6]: the CRC check used to run
         on a buffer readBytes had not filled, i.e. on stale stack. */
      if (got == 7 && resp[0] == SLAVE && resp[1] == fns[f]) {
        uint16_t want = crc16(resp, 5);
        uint16_t have = (uint16_t)resp[5] | ((uint16_t)resp[6] << 8);
        if (want == have) {
          uint16_t val = ((uint16_t)resp[3] << 8) | resp[4];
          Serial.print(F("SOIL,SCAN,fn=0x")); Serial.print(fns[f], HEX);
          Serial.print(F(" reg="));           Serial.print(a);
          Serial.print(F(" val="));           Serial.println(val);
          (*hits)++;
        }
      }
      delay(60);
    }
  }
}

/* Sweeps the low block (7-in-1 layout) plus the NPK-RS block 0x001E..0x0020
   and the JXCT config registers 0x0100..0x0101, so a non-standard map shows. */
void scanRegisters() {
  uint8_t hits = 0;

  Serial.println(F("SOIL,SCAN,begin"));
  scanRange(0x0000, 0x0030, &hits);
  scanRange(0x001E, 0x0020, &hits);
  scanRange(0x0100, 0x0101, &hits);
  Serial.print(F("SOIL,SCAN,end,hits="));
  Serial.println(hits);
}

/* Tries every plausible link setting — baud rate x slave address, both read
   function codes, both register blocks — so a probe that is alive but set to a
   different baud/address is found instead of guessing. A0 to GND only. */
void scanLink() {
  const uint32_t bauds[] = { 4800, 9600, 19200, 38400 };
  const uint8_t  nbauds = sizeof(bauds) / sizeof(bauds[0]);
  /* 247 is a common factory address and sits outside 1..3, so a probe set to
     it would never have been found by the old sweep. */
  const uint8_t  slaves[]  = { 1, 2, 3, 247 };
  const uint8_t  nslaves   = sizeof(slaves) / sizeof(slaves[0]);
  const char *err = "";
  uint8_t hits = 0;

  Serial.println(F("SOIL,SCAN,link,begin"));

  for (uint8_t b = 0; b < nbauds; b++) {
    rs485.end();
    rs485.begin(bauds[b]);
    delay(20);

    for (uint8_t s = 0; s < nslaves; s++) {
      const uint8_t slave = slaves[s];
      for (uint8_t f = 0; f < 2; f++) {
        const uint8_t fn = f ? 0x04 : 0x03;
        uint16_t v[7] = { 0, 0, 0, 0, 0, 0, 0 };

        if (readBlockFrom(slave, fn, 0x0000, 7, v, &err)) {
          Serial.print(F("SOIL,SCAN,link,baud=")); Serial.print(bauds[b]);
          Serial.print(F(",slave="));              Serial.print(slave);
          Serial.print(F(",fn=0x"));               Serial.print(fn, HEX);
          Serial.print(F(",map=7in1"));
          for (uint8_t i = 0; i < 7; i++) {
            Serial.print(',');
            Serial.print(i == 1 ? (int16_t)v[1] : (int)v[i]);
          }
          Serial.println();
          hits++;
          delay(80);
          continue;
        }

        if (readBlockFrom(slave, fn, 0x001E, 3, v + 4, &err)) {
          Serial.print(F("SOIL,SCAN,link,baud=")); Serial.print(bauds[b]);
          Serial.print(F(",slave="));              Serial.print(slave);
          Serial.print(F(",fn=0x"));               Serial.print(fn, HEX);
          Serial.print(F(",map=npk,n="));          Serial.print(v[4]);
          Serial.print(F(",p="));                  Serial.print(v[5]);
          Serial.print(F(",k="));                  Serial.println(v[6]);
          hits++;
        }
        delay(80);
      }
    }
  }

  rs485.end();
  rs485.begin(BAUD);                   // back to the speed the probe should use
  delay(20);
  Serial.print(F("SOIL,SCAN,link,end,hits="));
  Serial.println(hits);
}


/* Hands-free diagnostics: send "SCAN" (or "LINK") over USB at 115200 and the
   bridge runs both sweeps and prints them — no jumper needed. "MAP" prints the
   detected map, "RESET" restarts the sketch (re-reads the A0/A1 jumpers).
   Anything else, or nothing at all, is ignored, so the Pi can keep the port
   open. */
char cmdBuf[12];
uint8_t cmdLen = 0;

/* Reports what the Nano itself sees on the control pins. It cannot tell whether
   the wire reaches the HW-97, but it does catch a pin driven to the wrong
   level, a receiver left off, a bus stuck in break, and the A0/A1 jumpers. */
void printPins() {
  Serial.println(F("SOIL pins"));
  prettyStr("D6 RE", digitalRead(PIN_RE)
                      ? "HIGH - receiver OFF (should be LOW at rest)"
                      : "LOW - receiver on");
  prettyStr("D7 DE", digitalRead(PIN_DE)
                      ? "HIGH - driver ON"
                      : "LOW - driver off (correct at rest)");
  prettyStr("D8 RO", digitalRead(PIN_RO)
                      ? "HIGH - bus idle in mark (correct)"
                      : "LOW - bus in break: A/B inverted or RO shorted");
  prettyStr("A0 scan", digitalRead(PIN_SCAN) ? "not jumpered" : "jumpered to GND");
  prettyStr("A1 npk", digitalRead(PIN_NPK) ? "not jumpered" : "jumpered to GND");
  prettyStr("map", soilMap == MAP_7IN1 ? "7in1" : "npk");
  divider();
}

void handleCommand() {
  if (!strcasecmp(cmdBuf, "SCAN") || !strcasecmp(cmdBuf, "LINK")) {
    scanRegisters();
    scanLink();
  } else if (!strcasecmp(cmdBuf, "MAP")) {
    Serial.print(F("SOIL,BOOT,map="));
    Serial.print(soilMap == MAP_7IN1 ? F("7in1") : F("npk"));
    Serial.print(F(",baud="));
    Serial.print(BAUD);
    Serial.print(F(",slave="));
    Serial.println(SLAVE);
  } else if (!strcasecmp(cmdBuf, "PINS")) {
    printPins();
  } else if (!strcasecmp(cmdBuf, "RESET")) {
    /* Restart the sketch from the serial monitor: re-reads the A0/A1 jumpers
       and re-runs the map autodetect. The watchdog does the reboot ~15 ms
       later, so nothing else here runs. */
    Serial.flush();
    wdt_enable(WDTO_15MS);
    while (true) {}
  }
}

void checkCommand() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      cmdBuf[cmdLen] = 0;
      if (cmdLen) handleCommand();
      cmdLen = 0;
      continue;
    }
    if (cmdLen < sizeof(cmdBuf) - 1) cmdBuf[cmdLen++] = c;
  }
}


void loop() {
  checkCommand();

  uint16_t v[7] = { 0, 0, 0, 0, 0, 0, 0 };
  const char *err = "";

  if (readSample(v, &err)) {
    digitalWrite(PIN_LED, HIGH);
    prettySample(v);
    digitalWrite(PIN_LED, LOW);
  } else {
    prettyError(err, v);
  }

  printAir();
  delay(SAMPLE);
}
