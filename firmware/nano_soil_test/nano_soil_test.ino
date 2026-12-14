/*
 * Minimal NPK probe test — Arduino Nano + HW-97 (MAX485)
 *
 *   Nano D8  <-- RO
 *   Nano D9  --> DI
 *   Nano D6  --> RE   (active LOW)
 *   Nano D7  --> DE   (active HIGH)
 *   Nano 5V  --> VCC
 *   Nano GND --> GND, and the probe supply's GND
 *
 * Probe needs its own 9-24 V DC on brown/black; blue is B and yellow is A.
 * The sensor is a JXCT/JXBS Modbus unit: range 0-1999 mg/kg, 1 mg/kg
 * resolution, and only 2400/4800/9600 are documented speeds. Open the serial
 * monitor at 115200.
 *
 * Reads the NPK-RS block once a second, 9600 8N1, slave 1. A good read is:
 *
 *   [1]  N=36  P=104  K=110  mg/kg
 *
 * A bad one names the reason and then shows the bytes that actually arrived,
 * because "bytes received: 1" cannot tell a dead probe from a garbled reply:
 *
 *   [1]  silent - probe said nothing
 *        got=1 rx=00   rx: 00
 *        bus: 1 edges in 60 ms, RO went LOW (break / A-B inverted)
 *        -> nothing on the pair: power, GND, A/B or RE/DE
 *
 *   timeout  0 bytes     nothing on the wire: power, GND, RE stuck high
 *   silent   1 byte 0x00 only the receiver-enable transient -> no answer
 *   short    partial     bus contention, or a reply cut off mid-frame
 *   address  wrong slave
 *   framing  bytes, not Modbus -> usually A and B swapped
 *   crc      whole frame, bad CRC -> baud, termination or noise
 *
 * Note when comparing against published Arduino examples: most of them read
 * one byte of the value and never check the CRC, so a unit that answers
 * nothing at all displays "255 mg/kg" for N, P and K. That 255 is the missing
 * reply, not a reading. This sketch shows the CRC and length instead.
 *
 * The first failure also sweeps 2400/4800/9600/19200/38400 x slave 1/2/3/247
 * x function 0x03/0x04 x both register blocks, plus the manual's own
 * one-register-at-a-time frames, so a probe that is alive at another setting
 * is found rather than guessed at. Send 's' to sweep again.
 *
 * SoftwareSerial cannot receive while it transmits, so wiring DE to RE and
 * reading your own frame back does not work here. The boot self-test drives
 * the pair with DE high and DI idle-high instead: RO must then read HIGH, and
 * a steady LOW proves the transceiver is not reaching the pair. RO's idle
 * level is reported too, which catches a bus in break or A/B inverted.
 *
 * Reference bytes (computed, so you can compare against a logic analyser):
 *   request 01 03 00 1E 00 03 65 CD
 *   reply   01 03 06 00 24 00 68 00 6E 51 42       N=36 P=104 K=110
 */

#include <SoftwareSerial.h>

const int PIN_RO = 8;
const int PIN_DI = 9;
const int PIN_RE = 6;
const int PIN_DE = 7;

const uint8_t  DEF_SLAVE = 1;      // probe Modbus address
const uint32_t DEF_BAUD  = 9600;   // probe baud (the USB monitor is 115200)
const uint16_t TIMEOUT   = 300;    // ms to wait for a reply

SoftwareSerial rs485(PIN_RO, PIN_DI);

/* The link in use. The sweep moves these, so a probe found at another
   baud/address/block keeps being read without reflashing. */
uint32_t gBaud  = DEF_BAUD;
uint8_t  gSlave = DEF_SLAVE;
uint8_t  gFn    = 0x03;
uint16_t gStart = 0x001E;          // NPK-RS map: N, P, K
uint8_t  gCount = 3;
bool     gSingles = false;         // unit ignores multi-register reads

uint8_t gResp[5 + 2 * 7];          // largest reply: 7 registers
size_t  gGot  = 0;
bool    gBusLow = false;           // RO seen low during the bus watch
bool    gSwept = false;            // only auto-sweep once

enum Verdict { V_OK, V_TIMEOUT, V_SILENT, V_SHORT, V_ADDRESS, V_FRAMING, V_CRC };

uint16_t crc16(const uint8_t *d, int len) {
  uint16_t crc = 0xFFFF;
  for (int i = 0; i < len; i++) {
    crc ^= d[i];
    for (int b = 0; b < 8; b++)
      crc = (crc & 1) ? (crc >> 1) ^ 0xA001 : crc >> 1;
  }
  return crc;
}

const char *verdictName(Verdict v) {
  switch (v) {
    case V_OK:      return "ok";
    case V_TIMEOUT: return "timeout";
    case V_SILENT:  return "silent";
    case V_SHORT:   return "short";
    case V_ADDRESS: return "address";
    case V_FRAMING: return "framing";
    default:        return "crc";
  }
}

const char *verdictHint(Verdict v) {
  switch (v) {
    case V_TIMEOUT: return "nothing on the wire: power, GND, RE stuck high";
    case V_SILENT:  return "probe said nothing";
    case V_SHORT:   return "partial frame";
    case V_ADDRESS: return "answered, but not as this slave";
    case V_FRAMING: return "not Modbus - usually A and B swapped";
    case V_CRC:     return "frame arrived corrupt: baud, termination, noise";
    default:        return "";
  }
}

/* Switches the RS485 side to a new baud, keeping RO/DI where they are. */
void applyLink(uint32_t baud, uint8_t slave) {
  if (baud != gBaud) {
    rs485.end();
    rs485.begin(baud);
    delay(20);
  }
  gBaud  = baud;
  gSlave = slave;
}

void hexDump(const uint8_t *b, size_t n) {
  size_t lim = n > 16 ? 16 : n;
  for (size_t i = 0; i < lim; i++) {
    if (i) Serial.print(' ');
    if (b[i] < 0x10) Serial.print('0');
    Serial.print(b[i], HEX);
  }
  if (n > lim) Serial.print(F(" ..."));
}

/* Sends one 8-byte Modbus request and waits for `want` bytes back.
   DE and RE flip separately: the driver is on only while we talk, and the
   receiver stays off so our own frame cannot echo into RO. */
size_t xfer(const uint8_t *req, uint8_t *resp, size_t want) {
  while (rs485.available()) rs485.read();

  digitalWrite(PIN_RE, HIGH);   // receiver off while we talk
  digitalWrite(PIN_DE, HIGH);   // drive the bus
  rs485.write(req, 8);
  rs485.flush();                // wait for the last bit to leave
  delay(2);                     // margin for the stop bit
  digitalWrite(PIN_DE, LOW);    // release the driver
  digitalWrite(PIN_RE, LOW);    // receiver back on

  rs485.setTimeout(TIMEOUT);
  gGot = rs485.readBytes(resp, want);
  return gGot;
}

/* Builds an 8-byte Modbus read request: slave, fn, start hi/lo, count hi/lo,
   CRC low/high. */
void buildRequest(uint8_t fn, uint16_t start, uint8_t count, uint8_t *req) {
  req[0] = gSlave;
  req[1] = fn;
  req[2] = (uint8_t)(start >> 8);
  req[3] = (uint8_t)start;
  req[4] = 0x00;
  req[5] = count;
  uint16_t crc = crc16(req, 6);
  req[6] = crc & 0xFF;
  req[7] = crc >> 8;
}

/* Reads `count` holding registers from `start` into out[], and says exactly
   what happened when it fails. Values are filled in on V_OK only, including
   when every register is 0. */
Verdict readBlock(uint8_t fn, uint16_t start, uint8_t count, uint16_t *out) {
  uint8_t req[8];
  buildRequest(fn, start, count, req);

  const size_t want = 5 + 2 * (size_t)count;
  if (xfer(req, gResp, want) == 0) return V_TIMEOUT;

  /* One 0x00 is not a frame. It is RO coming out of high-Z when the receiver
     is re-enabled, i.e. the probe said nothing at all. Treating it as a
     truncated reply is what made this sketch report "bytes received: 1". */
  if (gGot == 1 && gResp[0] == 0x00) return V_SILENT;
  if (gGot != want)                  return V_SHORT;
  /* A different slave still answers with a well-formed frame, and a swapped
     A/B pair does not. Checking the CRC first is what makes that pair read as
     "framing" instead of looking like a probe set to another address. */
  if (gResp[0] != gSlave)
    return crc16(gResp, want) == 0 ? V_ADDRESS : V_FRAMING;
  if (gResp[1] != fn)                return V_FRAMING;
  if (gResp[2] != 2 * count)         return V_FRAMING;
  if (crc16(gResp, want) != 0)       return V_CRC;   // frame + CRC over itself

  for (uint8_t i = 0; i < count; i++)
    out[i] = ((uint16_t)gResp[3 + i * 2] << 8) | gResp[4 + i * 2];

  return V_OK;
}

/* Sends the current request again and counts transitions on RO directly for
   `windowMs`, instead of letting SoftwareSerial try to decode. This is the
   test that separates "the probe is mute" from "the probe is answering and we
   cannot sample it": a silent pair shows only the single re-enable edge,
   while a real frame at any of these bauds toggles dozens of times. */
uint16_t busEdges(uint16_t windowMs) {
  uint8_t req[8];
  buildRequest(gFn, gStart, gCount, req);

  while (rs485.available()) rs485.read();
  digitalWrite(PIN_RE, HIGH);
  digitalWrite(PIN_DE, HIGH);
  rs485.write(req, 8);
  rs485.flush();
  delay(2);
  digitalWrite(PIN_DE, LOW);
  digitalWrite(PIN_RE, LOW);

  uint16_t edges = 0;
  bool last = digitalRead(PIN_RO);
  gBusLow = false;
  uint32_t end = millis() + windowMs;

  while ((int32_t)(millis() - end) < 0) {
    bool now = digitalRead(PIN_RO);
    if (!now) gBusLow = true;
    if (now != last) { edges++; last = now; }
  }
  return edges;
}

/* Reads the adopted map into v[]. In singles mode the unit will not answer a
   multi-register read, so N, P and K each get their own request — the frames
   the sensor manual itself documents. */
Verdict readAdopted(uint16_t v[7]) {
  if (!gSingles) return readBlock(gFn, gStart, gCount, v);

  static const uint16_t regs[3] = { 0x001E, 0x001F, 0x0020 };
  for (uint8_t i = 0; i < 3; i++) {
    Verdict r = readBlock(gFn, regs[i], 1, &v[i]);
    if (r != V_OK) return r;
  }
  return V_OK;
}

void printValues(const uint16_t *v) {
  if (gCount == 3) {                                  // NPK-RS: mg/kg
    Serial.print(F("N="));  Serial.print(v[0]);
    Serial.print(F("  P=")); Serial.print(v[1]);
    Serial.print(F("  K=")); Serial.print(v[2]);
    Serial.println(F("  mg/kg"));
  } else {                                            // 7-in-1: raw registers
    Serial.print(F("moist=")); Serial.print(v[0]);
    Serial.print(F(" temp="));  Serial.print(v[1]);
    Serial.print(F(" ec="));    Serial.print(v[2]);
    Serial.print(F(" ph="));    Serial.print(v[3]);
    Serial.println();
    Serial.print(F("     N=")); Serial.print(v[4]);
    Serial.print(F("  P="));    Serial.print(v[5]);
    Serial.print(F("  K="));    Serial.print(v[6]);
    Serial.println(F("  (raw; moist/temp/ph are tenths)"));
  }
}

/* Reports the levels the Nano itself sees, before any traffic. RE high at
   rest means the receiver is permanently off, and RO low means the bus is in
   break — both look exactly like a dead probe from the reply side. */
void printPins() {
  Serial.print(F("D6 RE "));
  Serial.println(digitalRead(PIN_RE) ? F("HIGH - receiver OFF (wrong)")
                                     : F("LOW - receiver on"));
  Serial.print(F("D7 DE "));
  Serial.println(digitalRead(PIN_DE) ? F("HIGH - driver ON (wrong)")
                                     : F("LOW - driver off"));
  Serial.print(F("D8 RO "));
  Serial.println(digitalRead(PIN_RO) ? F("HIGH - bus idle in mark")
                                     : F("LOW - bus in break: A/B inverted"));
}

/* Registers the probe does not implement read back as 0, so an all-zero block
   is not evidence of a 7-in-1 probe — it is the NPK-RS probe echoing zeros at
   addresses it does not have. Without this the sweep adopts the 7-in-1 map and
   the real N/P/K at 0x001E never gets read. */
bool anyNonZero(const uint16_t *v, uint8_t n) {
  for (uint8_t i = 0; i < n; i++)
    if (v[i]) return true;
  return false;
}

/* Drives the bus ourselves and listens at the same time. SoftwareSerial cannot
   receive while it transmits, but it does not have to: with the driver enabled
   and DI idle high (SoftwareSerial leaves TX at mark), the pair is held at
   mark, so RO must read HIGH. A steady LOW here means the transceiver is not
   reaching the pair at all — A/B shorted at the screw terminal, the HW-97 not
   powered, or RO not connected.

   A swap at the far end does not affect this: the driver and receiver share
   the same A/B pins, so the loopback is correct either way. */
void driveTest() {
  digitalWrite(PIN_RE, LOW);      // receiver on
  digitalWrite(PIN_DE, HIGH);     // driver on, DI idle high = mark
  delay(2);
  bool driven = digitalRead(PIN_RO);
  digitalWrite(PIN_DE, LOW);      // release the driver
  delay(2);
  bool released = digitalRead(PIN_RO);

  Serial.print(F("drive: RO with driver on = "));
  Serial.println(driven ? F("HIGH  (ok: transceiver drives, receiver hears it)")
                        : F("LOW   (no differential: A/B shorted, module unpowered, RO open)"));
  Serial.print(F("       RO after release  = "));
  Serial.println(released ? F("HIGH  (something holds the pair at mark)")
                          : F("LOW   (nothing is driving or biasing the pair)"));
}

/* Tries every plausible link setting. A hit is adopted, so a probe that is
   merely on another baud or address starts working without a reflash. */
void sweep() {
  /* 2400/4800/9600 are the speeds the sensor manual lists; 19200 and 38400
     are there because units get reconfigured. Several reports say the unit
     arrived at 4800 even though 9600 is the documented default. */
  const uint32_t bauds[]  = { 2400, 4800, 9600, 19200, 38400 };
  const uint8_t  slaves[] = { 1, 2, 3, 247 };
  const uint8_t  fns[]    = { 0x03, 0x04 };

  gSwept = true;                 // a manual sweep counts as the one sweep
  bool hitAny = false;
  bool hitSingles = false;
  uint32_t hitBaud = DEF_BAUD;
  uint8_t  hitSlave = DEF_SLAVE;
  uint8_t  hitFn = 0x03;
  uint16_t hitStart = 0x001E;
  uint8_t  hitCount = 3;

  Serial.println(F("--- sweeping baud x slave x function x block ---"));

  for (uint8_t b = 0; b < 5 && !hitAny; b++) {
    for (uint8_t s = 0; s < 4 && !hitAny; s++) {
      applyLink(bauds[b], slaves[s]);

      Serial.print(F("  "));
      Serial.print(bauds[b]);
      Serial.print(F(" slave "));
      Serial.print(slaves[s]);
      Serial.print(F(" : "));

      bool found = false;
      Verdict last = V_TIMEOUT;

      for (uint8_t f = 0; f < 2 && !found; f++) {
        uint16_t v[7];

        last = readBlock(fns[f], 0x001E, 3, v);
        if (last == V_OK) {
          Serial.print(F("NPK 0x001E fn=0x")); Serial.print(fns[f], HEX);
          if (anyNonZero(v, 3)) {
            Serial.print(F(" -> N=")); Serial.print(v[0]);
            Serial.print(F(" P="));    Serial.print(v[1]);
            Serial.print(F(" K="));    Serial.println(v[2]);
          } else {
            /* Link is fine, the sensing element has nothing to report: out of
               soil, or dead. Still the right link setting to adopt. */
            Serial.println(F(" zero (link ok, no nutrients)"));
          }
          hitFn = fns[f]; hitStart = 0x001E; hitCount = 3;
          found = true;
          break;
        }

        last = readBlock(fns[f], 0x0000, 7, v);
        if (last == V_OK && anyNonZero(v, 7)) {
          Serial.print(F("7in1 0x0000 fn=0x")); Serial.print(fns[f], HEX);
          Serial.print(F(" -> moist=")); Serial.print(v[0]);
          Serial.print(F(" temp="));     Serial.print(v[1]);
          Serial.print(F(" ec="));       Serial.print(v[2]);
          Serial.print(F(" ph="));       Serial.print(v[3]);
          Serial.println(F(" (raw)"));
          hitFn = fns[f]; hitStart = 0x0000; hitCount = 7;
          found = true;
        }

        /* The manual's own frames read one register at a time. A unit that
           ignores a 3-register request (and every published sketch uses
           count=1) still answers these. Only worth the extra requests on the
           documented function code. */
        if (!found && f == 0) {
          uint16_t one[3];
          Verdict r = V_OK;
          for (uint8_t i = 0; i < 3; i++) {
            r = readBlock(fns[f], 0x001E + i, 1, &one[i]);
            if (r != V_OK) { last = r; break; }
          }
          if (r == V_OK) {
            last = V_OK;
            if (anyNonZero(one, 3)) {
              Serial.print(F("single regs fn=0x")); Serial.print(fns[f], HEX);
              Serial.print(F(" -> N=")); Serial.print(one[0]);
              Serial.print(F(" P="));    Serial.print(one[1]);
              Serial.print(F(" K="));    Serial.println(one[2]);
              hitFn = fns[f]; hitStart = 0x001E; hitCount = 3;
              hitSingles = true;
              found = true;
            }
          }
        }
      }

      if (found) {
        hitAny = true;
        hitBaud = bauds[b];
        hitSlave = slaves[s];
      } else {
        Serial.println(last == V_OK ? "zero (link ok, nothing to read)"
                                    : verdictName(last));
      }
      delay(50);
    }
  }

  if (hitAny) {
    applyLink(hitBaud, hitSlave);
    gFn = hitFn; gStart = hitStart; gCount = hitCount; gSingles = hitSingles;
    Serial.print(F("--- hit: "));
    Serial.print(hitBaud);
    Serial.print(F(" baud, slave "));
    Serial.print(hitSlave);
    Serial.print(hitSingles ? F(" (one register at a time)") : F(""));
    Serial.println(F(" - adopted ---"));
  } else {
    applyLink(DEF_BAUD, DEF_SLAVE);
    gFn = 0x03; gStart = 0x001E; gCount = 3; gSingles = false;
    Serial.println(F("--- no hits: power, GND or the A/B pair, not the map ---"));
  }
}

/* 's' sweeps on demand. Sent over USB so the probe side is never disturbed. */
void checkSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == 's' || c == 'S') sweep();
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_RE, OUTPUT);
  pinMode(PIN_DE, OUTPUT);
  digitalWrite(PIN_DE, LOW);
  digitalWrite(PIN_RE, LOW);      // receiver enabled at rest

  rs485.begin(gBaud);
  rs485.setTimeout(TIMEOUT);

  Serial.println(F("Nano started"));
  printPins();
  driveTest();
  Serial.print(F("link: baud="));
  Serial.print(gBaud);
  Serial.print(F(" slave="));
  Serial.print(gSlave);
  Serial.println(F("  ('s' to sweep)"));
}

void loop() {
  checkSerial();

  uint16_t v[7];
  Verdict r = readAdopted(v);

  Serial.print('[');
  Serial.print(millis() / 1000);
  Serial.print(F("] "));

  if (r == V_OK) {
    printValues(v);
  } else {
    Serial.print(verdictName(r));
    Serial.print(F(" - "));
    Serial.println(verdictHint(r));

    Serial.print(F("     got="));
    Serial.print(gGot);
    Serial.print(F(" rx="));
    if (!gGot || gResp[0] < 0x10) Serial.print('0');
    Serial.print(gGot ? gResp[0] : 0, HEX);
    Serial.print(F("   rx: "));
    hexDump(gResp, gGot);
    Serial.println();

    /* Was anything on the pair at all? This is what decides the next step:
       edges mean the probe talks and the fault is speed or timing; no edges
       mean the pair is electrically dead. 60 ms covers a full frame even at
       2400 baud. */
    uint16_t edges = busEdges(60);
    Serial.print(F("     bus: "));
    Serial.print(edges);
    Serial.print(F(" edges in 60 ms"));
    if (edges < 4) {                 // quiet: the idle level is worth reporting
      Serial.print(F(", RO "));
      Serial.print(gBusLow ? F("went LOW (break / A-B inverted)")
                           : F("stayed HIGH"));
    }
    Serial.println();
    Serial.println(edges >= 4
                   ? F("     -> probe is transmitting: a speed or sampling problem")
                   : F("     -> nothing on the pair: power, GND, A/B or RE/DE"));

    /* Sweep once, automatically. Before that the whole run is one timeout a
       second with no hint that the probe may simply be at 4800 or slave 247. */
    if (!gSwept) sweep();
  }

  delay(1000);
}
