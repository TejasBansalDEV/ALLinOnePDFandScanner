#!/usr/bin/env bash
# Rebuilds native/scan.{js,wasm}. Needs Emscripten (emcc) on PATH.
set -euo pipefail
cd "$(dirname "$0")"
emcc scan.c -O3 -ffast-math -msimd128 -o scan.mjs \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker -sFILESYSTEM=0 -sALLOW_MEMORY_GROWTH=1 \
  -sMAXIMUM_MEMORY=2147483648 -sINITIAL_MEMORY=33554432 -sEXPORTED_RUNTIME_METHODS=[] --no-entry
ls -la scan.mjs scan.wasm
