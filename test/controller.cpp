// Host-only harness. Exercises the actual sketch against fake contacts and samples.
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <string>
#define EASYCO_HOST_TEST
constexpr char DEVICE[]="11111111-2222-3333-4444-555555555555";
constexpr int TRAY=1, INPUT_PULLUP=2, LOW=0;
constexpr long ZERO=20;
constexpr float COUNTS_PER_GRAM=10;
unsigned long ms=0;
unsigned long millis(){return ms;}
int contacts[40]={};
void pinMode(int,int){}
int digitalRead(int i){return contacts[i];}
struct HX711 {
  long raw=0;
  void begin(int,int){}
  bool wait_ready_timeout(int){return true;}
  long read(){return raw;}
};
struct FakeSerial {
  std::string input;
  void begin(int speed){assert(speed==115200);}
  bool available(){return !input.empty();}
  char read(){char c=input.front();input.erase(0,1);return c;}
  template<typename ...T> void printf(const char *format,T...args){std::printf(format,args...);}
} Serial;
#include "../hardware/easyco_bench/easyco_bench.ino"
void sample(int grams,int n=3){
  scale.raw=ZERO+grams*10;
  while(n--){ms+=100;loop();}
}
int main(){
  setup();
  const std::string suffix=" aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee 7\n";
  Serial.input=std::string("EASYCO/1 aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")+suffix;
  sample(1560);
  assert(sequence==0);
  Serial.input=std::string("EASYCO/1 ")+DEVICE+suffix;
  sample(1560,2);
  assert(sequence==7);
  sample(1560);
  assert(sequence==8);
  contacts[DOOR_PIN]=contacts[LATCH_PIN]=1;
  sample(1560);
  sample(1250,1);
  sample(1040);
  contacts[DOOR_PIN]=0;
  sample(1040);
  contacts[LATCH_PIN]=0;
  sample(1040);
  assert(sequence==12);
  return 0;
}
