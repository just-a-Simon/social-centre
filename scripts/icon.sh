#!/bin/sh
# Regenerates the icon files from assets/icon.svg. Needs macOS and Google Chrome.
set -eu
cd "$(dirname "$0")/../assets"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
printf '<style>*{margin:0}img{display:block;width:1024px}</style><img src="file://%s/icon.svg">' "$PWD" > "$tmp/icon.html"
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --user-data-dir="$tmp/chrome" \
  --allow-file-access-from-files --default-background-color=00000000 --force-device-scale-factor=1 \
  --window-size=1024,1024 --screenshot="$tmp/1024.png" "file://$tmp/icon.html" 2>/dev/null
mkdir "$tmp/icon.iconset"
for size in 16 32 48 128 256 512; do
  sips -z $size $size "$tmp/1024.png" --out "$tmp/$size.png" >/dev/null
done
for size in 16 32 128 256 512; do
  cp "$tmp/$size.png" "$tmp/icon.iconset/icon_${size}x$size.png"
  sips -z $((size * 2)) $((size * 2)) "$tmp/1024.png" --out "$tmp/icon.iconset/icon_${size}x$size@2x.png" >/dev/null
done
iconutil -c icns "$tmp/icon.iconset" -o icon.icns
cp "$tmp/512.png" icon.png
# An .ico file is a small directory followed by the PNG files.
python3 - "$tmp" <<'PY'
import struct, sys
images = [(size, open(f"{sys.argv[1]}/{size}.png", "rb").read()) for size in (16, 32, 48, 256)]
offset = 6 + 16 * len(images)
entries = b""
for size, data in images:
    entries += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(data), offset)
    offset += len(data)
with open("icon.ico", "wb") as file:
    file.write(struct.pack("<HHH", 0, 1, len(images)) + entries + b"".join(data for _, data in images))
PY
