// Easyco 1 bench reference: ESP32 Arduino + bogde/HX711, ONE tray.
// Inputs only. Contacts are isolated test switches to GND, active LOW.
// No actuator, relay, card data or payment command is supported here.
#ifndef EASYCO_HOST_TEST
#include <Arduino.h>
#include <HX711.h>
#endif
#include <math.h>
#include <stdio.h>
#include <string.h>

// Replace these for your bench. Keep COUNTS_PER_GRAM at zero to read raw values.
#ifndef EASYCO_HOST_TEST
constexpr char DEVICE[] = "SET-YOUR-DEVICE-UUID";
constexpr int TRAY = 1;
constexpr long ZERO = 0;
constexpr float COUNTS_PER_GRAM = 0.0f;
#endif
constexpr int DATA_PIN=32, CLOCK_PIN=33, DOOR_PIN=25, LATCH_PIN=26, READY_PIN=27;
HX711 scale;
char channel[37]={};
unsigned long sequence=0, sentAt=0;
long lastGrams=-1, candidate=0;
int lastContacts=-1, candidateContacts=-1;
unsigned samples=0;

void handshake(const char *line) {
  char device[37]={}, run[37]={}, extra=0;
  unsigned long after=0;
  if (sscanf(line,"EASYCO/1 %36[0-9a-f-] %36[0-9a-f-] %lu %c",device,run,&after,&extra)!=3 ||
      strlen(device)!=36 || strcmp(device,DEVICE)!=0 || strlen(run)!=36 || after>=4294967295UL) return;
  if (strcmp(channel,run)!=0) {
    strcpy(channel,run);
    sequence=after;
  } else if (after>sequence) sequence=after;
  lastContacts=-1;
  samples=0;
}

void setup() {
  Serial.begin(115200);
  pinMode(DOOR_PIN,INPUT_PULLUP);
  pinMode(LATCH_PIN,INPUT_PULLUP);
  pinMode(READY_PIN,INPUT_PULLUP);
  scale.begin(DATA_PIN,CLOCK_PIN);
}

void loop() {
  static char line[128];
  static size_t length=0;
  while (Serial.available()) {
    char c=Serial.read();
    if (c=='\n') {
      if (length<sizeof(line)) {line[length]=0;handshake(line);}
      length=0;
    } else if (length<sizeof(line)) line[length++]=c;
  }
  if (!scale.wait_ready_timeout(120)) {samples=0;return;}
  const long raw=scale.read();
  if (COUNTS_PER_GRAM==0.0f) {
    Serial.printf("RAW %ld\n",raw);
    return;
  }
  if (!channel[0] || sequence>=4294967295UL) return;
  const float value=(raw-ZERO)/COUNTS_PER_GRAM;
  if (!isfinite(value) || value < -2 || value>100000000) {samples=0;return;}
  const long grams=value<0?0:lroundf(value);
  const bool closed=digitalRead(DOOR_PIN)==LOW;
  const bool locked=digitalRead(LATCH_PIN)==LOW;
  const bool ready=digitalRead(READY_PIN)==LOW;
  const int contacts=int(closed)+2*int(locked)+4*int(ready);
  if (!samples || contacts!=candidateContacts || labs(grams-candidate)>2) {
    candidate=grams;candidateContacts=contacts;samples=1;return;
  }
  if (samples<3) ++samples;
  if (samples<3) return;
  const unsigned long now=millis();
  if (contacts==lastContacts && labs(grams-lastGrams)<=2 && now-sentAt<5000) return;
  Serial.printf("{\"protocol\":\"easyco-1\",\"device\":\"%s\",\"channel\":\"%s\","
                "\"seq\":%lu,\"grams\":{\"%d\":%ld},\"door\":\"%s\",\"locked\":%s,\"reader\":\"%s\"}\n",
                DEVICE,channel,++sequence,TRAY,grams,closed?"closed":"open",
                locked?"true":"false",ready?"ready":"offline");
  lastGrams=grams;lastContacts=contacts;sentAt=now;
}
