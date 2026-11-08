/*
 * Agri-Atlas soil bridge — Arduino Nano + HW-97 (MAX485) -> USB serial
 *
 *   Nano            HW-97             7-in-1 RS485 probe
 *   D2   <---------- RO
 *   D3   ----------> DI
 *   D4   ----------> RE + DE (tied)
 *   5V   ----------> VCC
 *   GND  ----------> GND ------------ probe GND
 *                    A / B ---------- probe RS485 pair
 *
 * The probe needs its own 5-12 V supply; its ground must be common with the
 * Nano. Wires it, then open the serial monitor at 115200 baud.
 *
 * Output, one line per sample (2 s):
 *   SOIL,<moisture %>,<temp C>,<EC mS/cm>,<pH>,<N>,<P>,<K>
 *   SOIL,ERR,<reason>
 *
 * The Pi reads exactly that (pi/sensors.py, AGRI_NPK_BACKEND=nano).
 */

#include <SoftwareSerial.h>

#define PIN_RO   2
#define PIN_DI   3
#define PIN_DE   4
#define PIN_LED  13

const uint8_t  SLAVE   = 1;      // probe Modbus address
const uint32_t BAUD    = 9600;   // probe baud
const uint16_t SAMPLE  = 2000;   // ms between samples
const uint16_t TIMEOUT = 300;    // ms to wait for a reply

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

/* Returns true and fills v[] when the probe answered with a valid frame. */
bool readProbe(uint16_t v[7], const char **err) {
  uint8_t req[8] = { SLAVE, 0x03, 0x00, 0x00, 0x00, 0x07, 0, 0 };
  uint16_t crc = crc16(req, 6);
  req[6] = crc & 0xFF;
  req[7] = crc >> 8;

  while (rs485.available()) rs485.read();

  digitalWrite(PIN_DE, HIGH);          // drive the bus
  rs485.write(req, 8);
  rs485.flush();                       // wait for the last bit
  delay(2);                            // margin for the stop bit
  digitalWrite(PIN_DE, LOW);           // release before listening

  uint8_t resp[19];
  rs485.setTimeout(TIMEOUT);
  size_t got = rs485.readBytes(resp, 19);
  if (got == 0)      { *err = "timeout"; return false; }
  if (got != 19)     { *err = "short";   return false; }
  if (resp[1] != 0x03 || resp[2] != 14) { *err = "framing"; return false; }

  uint16_t want = crc16(resp, 17);
  uint16_t have = (uint16_t)resp[17] | ((uint16_t)resp[18] << 8);
  if (want != have)  { *err = "crc"; return false; }

  for (uint8_t i = 0; i < 7; i++)
    v[i] = ((uint16_t)resp[3 + i * 2] << 8) | resp[4 + i * 2];
  return true;
}

void setup() {
  pinMode(PIN_DE, OUTPUT);
  digitalWrite(PIN_DE, LOW);           // listen by default
  pinMode(PIN_LED, OUTPUT);

  Serial.begin(115200);
  rs485.begin(BAUD);
  Serial.println("SOIL,BOOT");
}

void loop() {
  uint16_t v[7];
  const char *err = "";

  if (readProbe(v, &err)) {
    digitalWrite(PIN_LED, HIGH);
    Serial.print(F("SOIL,"));
    Serial.print(v[0] / 10.0, 1); Serial.print(',');
    Serial.print(v[1] / 10.0, 1); Serial.print(',');
    Serial.print(v[2] / 1000.0, 2); Serial.print(',');
    Serial.print(v[3] / 10.0, 2); Serial.print(',');
    Serial.print(v[4]); Serial.print(',');
    Serial.print(v[5]); Serial.print(',');
    Serial.println(v[6]);
    digitalWrite(PIN_LED, LOW);
  } else {
    Serial.print(F("SOIL,ERR,"));
    Serial.println(err);
  }

  delay(SAMPLE);
}
