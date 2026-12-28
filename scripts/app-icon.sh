#!/bin/sh
# Makes app/icon.icns from app/icon.svg. Only on a Mac, by hand, when the drawing changes.
set -eu
cd "$(dirname "$0")/../app"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/icon.iconset"
sips -s format png -z 1024 1024 icon.svg --out "$work/base.png" >/dev/null
for size in 16 32 128 256 512; do
  double=$((size * 2))
  sips -z "$size" "$size" "$work/base.png" \
    --out "$work/icon.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z "$double" "$double" "$work/base.png" \
    --out "$work/icon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$work/icon.iconset" -o icon.icns
