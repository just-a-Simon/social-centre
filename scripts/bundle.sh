#!/bin/sh
# Builds dist/Social Centre.app
set -eu
cd "$(dirname "$0")/.."
cargo build --release "$@"
app="dist/Social Centre.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp target/release/social-centre "$app/Contents/MacOS/"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Social Centre</string>
<key>CFBundleIdentifier</key><string>local.socialcentre.app</string>
<key>CFBundleExecutable</key><string>social-centre</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSCameraUsageDescription</key><string>Rozmowy wideo i zdjęcia w aplikacjach społecznościowych.</string>
<key>NSMicrophoneUsageDescription</key><string>Rozmowy i wiadomości głosowe w aplikacjach społecznościowych.</string>
</dict></plist>
PLIST
codesign --force --sign - "$app"
echo "Gotowe: $PWD/$app"
