#!/bin/sh
# Builds src/doom.wasm from id Software's linuxdoom-1.10 and doom/i_slashvibe.c.
# Downloads the DOOM source, wasi-sdk and Freedoom into .cache/ the first time.
# wasm32 keeps pointers 32-bit: linuxdoom stores pointers in ints and breaks on 64-bit.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
CACHE="$ROOT/.cache"
WASI_SDK_VERSION=34
FREEDOOM_VERSION=0.13.0

case "$(uname -m)" in
  arm64) WASI_ARCH=arm64 ;;
  *) WASI_ARCH=x86_64 ;;
esac

if [ ! -x "$CACHE/wasi-sdk/bin/clang" ]; then
  mkdir -p "$CACHE/wasi-sdk"
  curl -fsSL "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-$WASI_SDK_VERSION/wasi-sdk-$WASI_SDK_VERSION.0-$WASI_ARCH-macos.tar.gz" \
    | tar xz --strip-components=1 -C "$CACHE/wasi-sdk"
fi

if [ ! -d "$CACHE/doom-src/linuxdoom-1.10" ]; then
  mkdir -p "$CACHE/doom-src"
  curl -fsSL https://codeload.github.com/id-Software/DOOM/tar.gz/refs/heads/master \
    | tar xz --strip-components=1 -C "$CACHE/doom-src"
fi

if [ ! -f "$ROOT/wad/freedoom1.wad" ]; then
  mkdir -p "$CACHE/freedoom" "$ROOT/wad"
  curl -fsSL -o "$CACHE/freedoom/freedoom.zip" \
    "https://github.com/freedoom/freedoom/releases/download/v$FREEDOOM_VERSION/freedoom-$FREEDOOM_VERSION.zip"
  unzip -o -q -j "$CACHE/freedoom/freedoom.zip" "freedoom-$FREEDOOM_VERSION/freedoom1.wad" "freedoom-$FREEDOOM_VERSION/COPYING.txt" -d "$ROOT/wad"
fi

BUILD="$CACHE/build"
rm -rf "$BUILD"
mkdir -p "$BUILD"
cp "$CACHE"/doom-src/linuxdoom-1.10/*.c "$CACHE"/doom-src/linuxdoom-1.10/*.h "$BUILD/"
rm "$BUILD"/i_main.c "$BUILD"/i_system.c "$BUILD"/i_video.c "$BUILD"/i_sound.c "$BUILD"/i_net.c
cp "$ROOT/doom/i_slashvibe.c" "$BUILD/"

# D_DoomMain ends in an endless loop; the host drives the frames with doom_tick instead.
sed -i '' 's|D_DoomLoop ();  // never returns|return;|' "$BUILD/d_main.c"

# The view exactly on a wall vertex makes FixedDiv(0,0) index tantoangle ~256 MB out: DOS read garbage, wasm traps.
# Same guard as PrBoom.
sed -i '' 's|    angle = (tantoangle\[ FixedDiv(dy,dx)|    if (!dx) return 0;\
&|' "$BUILD/r_main.c"
grep -q 'if (!dx) return 0;' "$BUILD/r_main.c"

"$CACHE/wasi-sdk/bin/clang" \
  --target=wasm32-wasip1 -mexec-model=reactor -O2 -std=gnu89 -w \
  -DNORMALUNIX -DLINUX -D_WASI_EMULATED_MMAN \
  -Wno-error=implicit-function-declaration -Wno-error=int-conversion \
  -Wno-error=incompatible-pointer-types -Wno-error=implicit-int -Wno-error=return-type \
  -Wl,-z,stack-size=1048576 -Wl,--initial-memory=67108864 \
  "$BUILD"/*.c -o "$ROOT/src/doom.wasm"

echo "built src/doom.wasm"
