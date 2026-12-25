#include <cstdio>
#include <cstddef>
#include <windows.h>
#include "sdrplay_api.h"
#define P(s,f) printf("%-48s %4zu\n", #s "." #f, offsetof(s,f))
int main(){
  printf("sizeof DevParams %zu RxChannelParams %zu TunerParams %zu\n", sizeof(sdrplay_api_DevParamsT), sizeof(sdrplay_api_RxChannelParamsT), sizeof(sdrplay_api_TunerParamsT));
  P(sdrplay_api_DevParamsT, ppm); P(sdrplay_api_DevParamsT, fsFreq); P(sdrplay_api_DevParamsT, rsp1aParams); P(sdrplay_api_DevParamsT, rsp2Params); P(sdrplay_api_DevParamsT, rspDuoParams); P(sdrplay_api_DevParamsT, rspDxParams);
  P(sdrplay_api_Rsp1aParamsT, rfNotchEnable); P(sdrplay_api_Rsp1aParamsT, rfDabNotchEnable);
  P(sdrplay_api_RspDuoParamsT, extRefOutputEn);
  P(sdrplay_api_RspDxParamsT, hdrEnable); P(sdrplay_api_RspDxParamsT, biasTEnable); P(sdrplay_api_RspDxParamsT, antennaSel); P(sdrplay_api_RspDxParamsT, rfNotchEnable); P(sdrplay_api_RspDxParamsT, rfDabNotchEnable);
  P(sdrplay_api_RxChannelParamsT, tunerParams); P(sdrplay_api_RxChannelParamsT, ctrlParams); P(sdrplay_api_RxChannelParamsT, rsp1aTunerParams); P(sdrplay_api_RxChannelParamsT, rsp2TunerParams); P(sdrplay_api_RxChannelParamsT, rspDuoTunerParams); P(sdrplay_api_RxChannelParamsT, rspDxTunerParams);
  P(sdrplay_api_TunerParamsT, bwType); P(sdrplay_api_TunerParamsT, ifType); P(sdrplay_api_TunerParamsT, loMode); P(sdrplay_api_TunerParamsT, gain); P(sdrplay_api_TunerParamsT, rfFreq); P(sdrplay_api_TunerParamsT, dcOffsetTuner);
  P(sdrplay_api_GainT, gRdB); P(sdrplay_api_GainT, LNAstate); P(sdrplay_api_GainT, minGr);
  P(sdrplay_api_RfFreqT, rfHz);
  P(sdrplay_api_ControlParamsT, dcOffset); P(sdrplay_api_ControlParamsT, decimation); P(sdrplay_api_ControlParamsT, agc); P(sdrplay_api_ControlParamsT, adsbMode);
  P(sdrplay_api_AgcT, enable); P(sdrplay_api_AgcT, setPoint_dBfs);
  P(sdrplay_api_DecimationT, enable); P(sdrplay_api_DecimationT, decimationFactor); P(sdrplay_api_DecimationT, wideBandSignal);
  P(sdrplay_api_Rsp1aTunerParamsT, biasTEnable);
  P(sdrplay_api_Rsp2TunerParamsT, biasTEnable); P(sdrplay_api_Rsp2TunerParamsT, amPortSel); P(sdrplay_api_Rsp2TunerParamsT, antennaSel); P(sdrplay_api_Rsp2TunerParamsT, rfNotchEnable);
  P(sdrplay_api_RspDuoTunerParamsT, biasTEnable); P(sdrplay_api_RspDuoTunerParamsT, tuner1AmPortSel); P(sdrplay_api_RspDuoTunerParamsT, tuner1AmNotchEnable); P(sdrplay_api_RspDuoTunerParamsT, rfNotchEnable); P(sdrplay_api_RspDuoTunerParamsT, rfDabNotchEnable);
  P(sdrplay_api_RspDxTunerParamsT, hdrBw);
  return 0;
}
