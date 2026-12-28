#!/bin/sh
# Usage: scripts/macos.sh [arm64|x86_64]    (default: this Mac)
# Builds dist/macos-<cpu>/Social Centre.app, and a disk image and a zip of it.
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
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>CFBundleName</key><string>Social Centre</string>
<key>CFBundleIdentifier</key><string>local.socialcentre.app</string>
<key>CFBundleExecutable</key><string>social-centre</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
for key in CFBundleShortVersionString CFBundleVersion; do
  plutil -insert "$key" -string "$version" "$app/Contents/Info.plist"
done
# What macOS says when it asks for the camera, the microphone and Bluetooth.
for key in NSBluetoothAlwaysUsageDescription NSCameraUsageDescription NSMicrophoneUsageDescription; do
  text=$(plutil -extract "permission.$key" raw src/i18n/en-US.json)
  plutil -insert "$key" -string "$text" "$app/Contents/Info.plist"
done
for file in src/i18n/*.json; do
  tag=$(basename "$file" .json)
  [ "$tag" != en-US ] || tag=en
  mkdir "$app/Contents/Resources/$tag.lproj"
  plutil -extract permission xml1 -o "$app/Contents/Resources/$tag.lproj/InfoPlist.strings" "$file"
done
codesign --force --sign - "$app"
ditto -c -k --keepParent "$app" "dist/social-centre-macos-$cpu.zip"
# The window of the disk image shows the app next to the folder that it belongs in.
disk=$(mktemp -d)
trap 'rm -rf "$disk"' EXIT
ditto "$app" "$disk/Social Centre.app"
ln -s /Applications "$disk/Applications"
image="dist/social-centre-macos-$cpu.dmg"
# Other programs, such as the search, may hold on to it for a moment.
for attempt in 1 2 3; do
  ! hdiutil create -quiet -ov -fs HFS+ -format UDZO -volname "Social Centre" -srcfolder "$disk" "$image" || break
  [ "$attempt" != 3 ] || { echo "Could not make $image" >&2; exit 1; }
  sleep 5
done
echo "Built $app"
