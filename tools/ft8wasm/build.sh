#!/bin/sh
# Runs INSIDE the emscripten container (see build.ps1). Compiles ft8_lib + src/ft8x.c to WebAssembly.
set -e
cd /work
FT=.cache/ft8_lib
mkdir -p out
emcc -O3 -flto -I"$FT" \
  src/ft8x.c \
  $FT/ft8/message.c $FT/ft8/text.c $FT/ft8/decode.c $FT/ft8/encode.c \
  $FT/ft8/constants.c $FT/ft8/crc.c $FT/ft8/ldpc.c \
  $FT/common/monitor.c $FT/fft/kiss_fft.c $FT/fft/kiss_fftr.c \
  -o out/ft8x.js \
  --no-entry \
  -sEXPORT_NAME=createFt8x -sEXPORT_ES6=1 -sENVIRONMENT=web,worker,node \
  -sEXPORTED_FUNCTIONS=_init_decode,_exec_decode,_result_size,_slot_samples,_encode_samples,_exec_encode,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPF32,HEAPU8 \
  -sSTACK_SIZE=2MB -sALLOW_MEMORY_GROWTH=1 -sNO_FILESYSTEM=1 -sAUTO_NATIVE_LIBRARIES=0
ls -l out
