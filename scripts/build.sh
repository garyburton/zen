#!/usr/bin/env bash
# Build the Blood wasm core into web/zen.wasm
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.blood/bin:$PATH"
export BLOOD_CC="${BLOOD_CC:-$HOME/.local/bin/clang}"
export BLOOD_WASM_LD="${BLOOD_WASM_LD:-$HOME/.local/clang19/usr/lib/llvm-19/bin/wasm-ld}"
blood check
blood build . --target wasm32-unknown-unknown --emit cdylib -o web/zen.wasm
ls -la web/zen.wasm
