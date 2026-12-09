#!/bin/sh
# Builds rex-wasm for the site and writes it to site/rex/: rex_wasm.js (wasm-bindgen's ES module) and
# rex_wasm_bg.wasm. Both are committed, since the site has no build step: run this after a compiler
# change, from anywhere. Needs the wasm32-unknown-unknown target and wasm-bindgen-cli at the version
# Cargo.lock pins for wasm-bindgen.
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
# Built for size, not speed: these apply to this build only, not to the workspace's release profile
CARGO_PROFILE_RELEASE_OPT_LEVEL=z CARGO_PROFILE_RELEASE_LTO=true CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 \
CARGO_PROFILE_RELEASE_PANIC=abort CARGO_PROFILE_RELEASE_STRIP=true \
  cargo build -p rex-wasm --release --target wasm32-unknown-unknown
wasm-bindgen --target web --no-typescript --out-dir site/rex target/wasm32-unknown-unknown/release/rex_wasm.wasm
ls -l site/rex
