#!/bin/sh
# Usage: scripts/macos.sh [arm64|x86_64]    (default: this Mac)
# Builds dist/macos-<cpu>/Social Centre.app and a zip of it.
# Building for the other CPU needs rustup: brew install rustup
set -eu
cd "$(dirname "$0")/.."
cpu=${1:-$(uname -m)}
case $cpu in
  arm64) target=aarch64-apple-darwin ;;
  x86_64) target=x86_64-apple-darwin ;;
  *) echo "Unknown CPU: $cpu" >&2; exit 1 ;;
esac
cargo build --release --locked --target "$target"
app="dist/macos-$cpu/Social Centre.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp assets/icon.icns "$app/Contents/Resources/"
cp "target/$target/release/social-centre" "$app/Contents/MacOS/"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Social Centre</string>
<key>CFBundleIdentifier</key><string>local.socialcentre.app</string>
<key>CFBundleExecutable</key><string>social-centre</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSBluetoothAlwaysUsageDescription</key><string>Logowanie do Google i Apple kluczem dostępu z telefonu (kod QR).</string>
<key>NSCameraUsageDescription</key><string>Rozmowy wideo i zdjęcia w aplikacjach społecznościowych.</string>
<key>NSMicrophoneUsageDescription</key><string>Rozmowy i wiadomości głosowe w aplikacjach społecznościowych.</string>
</dict></plist>
PLIST
codesign --force --sign - "$app"
ditto -c -k --keepParent "$app" "dist/social-centre-macos-$cpu.zip"
echo "Built $app"
