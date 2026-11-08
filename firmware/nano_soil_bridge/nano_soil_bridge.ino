/*
 * Agri-Atlas soil bridge — Arduino Nano + HW-97 (MAX485) -> USB serial
 *
 *   Nano            HW-97             RS485 NPK probe (JXBS-3001-NPK-RS)
 *   D8   <---------- RO
 *   D9   ----------> DI
 *   D6   ----------> RE   (active LOW:  LOW = receiver on)
 *   D7   ----------> DE   (active HIGH: HIGH = driver on)
 *   5V   ----------> VCC
 *   GND  ----------> GND ------------ probe GND
 *                    A / B ---------- probe RS485 pair
 *
 * The probe is labelled 12-24 V DC and must have its own supply; its ground
 * must be common with the Nano. This model measures nitrogen, phosphorus and
 * potassium ONLY — no moisture, temperature, EC or pH. Wire it, then open the
 * serial monitor at 115200 baud.
 *
 * Output, one sample per 2 s:
 *   SOIL,,,,<N>,<P>,<K>                    nutrients in mg/kg (NPK-RS map)
 *   SOIL,ERR,<reason>,n=<N>,p=<P>,k=<K>    raw values kept for diagnosis
 *   SOIL,SCAN,fn=0x3 reg=<addr> val=<n>    only when A0 is jumpered to GND
 *
 * The four empty fields are deliberate: the Pi maps them to null
 * (pi/sensors.py, AGRI_NPK_BACKEND=nano) so they show as "No data".
 */

#include <SoftwareSerial.h>

#define PIN_RO   8
#define PIN_DI   9
#define PIN_RE   6
#define PIN_DE   7
#define PIN_LED  13

const uint8_t  SLAVE   = 1;      // probe Modbus address
const uint32_t BAUD    = 9600;   // probe baud
const uint16_t SAMPLE  = 2000;   // ms between samples
const uint16_t TIMEOUT = 300;    // ms to wait for a reply

/* Registers 0x00..0x1F are swept at boot only when A0 is jumpered to GND, so
   the probe's map can be inspected on demand without reflashing. */
#define PIN_SCAN A0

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
  return rs485.readBytes(resp, want);
}

void setup() {
  pinMode(PIN_RE, OUTPUT);
  digitalWrite(PIN_RE, LOW);           // receiver enabled (RE is active-low)
  pinMode(PIN_DE, OUTPUT);
  digitalWrite(PIN_DE, LOW);           // driver off = listen
  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_SCAN, INPUT_PULLUP);

  Serial.begin(115200);
  rs485.begin(BAUD);
  Serial.println("SOIL,BOOT");

  if (digitalRead(PIN_SCAN) == LOW)     // A0 jumpered to GND = inspect the map
    scanRegisters();
}

/* Reads the NPK-RS measurement block: 0x001E..0x0020 = N, P, K (mg/kg).
   v[] is filled whenever the frame is valid, including when all three are 0. */
bool readNpk(uint16_t v[3], const char **err) {
  uint8_t req[8] = { SLAVE, 0x03, 0x00, 0x1E, 0x00, 0x03, 0, 0 };
  uint16_t crc = crc16(req, 6);
  req[6] = crc & 0xFF;
  req[7] = crc >> 8;

  uint8_t resp[11];
  size_t got = xfer(req, resp, 11);
  if (got == 0)  { *err = "timeout"; return false; }
  if (got != 11) { *err = "short";   return false; }
  if (resp[1] != 0x03 || resp[2] != 6) { *err = "framing"; return false; }

  uint16_t want = crc16(resp, 9);
  uint16_t have = (uint16_t)resp[9] | ((uint16_t)resp[10] << 8);
  if (want != have) { *err = "crc"; return false; }

  for (uint8_t i = 0; i < 3; i++)
    v[i] = ((uint16_t)resp[3 + i * 2] << 8) | resp[4 + i * 2];

  /* N, P and K are never all zero in real soil, and an ion-selective head
     reads 0 out of soil or when it is dead — so don't pass it on as a value. */
  if (v[0] == 0 && v[1] == 0 && v[2] == 0) { *err = "zero"; return false; }

  return true;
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
      uint16_t want = crc16(resp, 5);
      uint16_t have = (uint16_t)resp[5] | ((uint16_t)resp[6] << 8);
      if (got == 7 && resp[0] == SLAVE && resp[1] == fns[f] && want == have) {
        uint16_t val = ((uint16_t)resp[3] << 8) | resp[4];
        Serial.print(F("SOIL,SCAN,fn=0x")); Serial.print(fns[f], HEX);
        Serial.print(F(" reg="));           Serial.print(a);
        Serial.print(F(" val="));           Serial.println(val);
        (*hits)++;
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


void loop() {
  uint16_t v[3] = { 0, 0, 0 };
  const char *err = "";

  if (readNpk(v, &err)) {
    digitalWrite(PIN_LED, HIGH);
    /* Four empty fields: this probe has no moisture / temperature / EC / pH
       channel, so those stay null instead of showing a made-up number. */
    Serial.print(F("SOIL,,,,"));
    Serial.print(v[0]); Serial.print(',');
    Serial.print(v[1]); Serial.print(',');
    Serial.println(v[2]);
    digitalWrite(PIN_LED, LOW);
  } else {
    Serial.print(F("SOIL,ERR,"));
    Serial.print(err);
    Serial.print(F(",n=")); Serial.print(v[0]);
    Serial.print(F(",p=")); Serial.print(v[1]);
    Serial.print(F(",k=")); Serial.println(v[2]);
  }

  delay(SAMPLE);
}
