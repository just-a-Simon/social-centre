#!/bin/sh
# Runs inside the image from windows.Dockerfile. Called by windows.sh.
set -eu
cargo build --release --locked --target x86_64-pc-windows-gnullvm --target aarch64-pc-windows-gnullvm
for pair in x86_64:x64 aarch64:arm64; do
  cpu=${pair#*:}
  release=$CARGO_TARGET_DIR/${pair%:*}-pc-windows-gnullvm/release
  folder=$(mktemp -d)
  cp "$release/social-centre.exe" "$folder/"
  # Finds the installed WebView2 runtime; must sit next to the program.
  loader=$(ls -t "$release"/build/webview2-com-sys*/*/out/"$cpu"/WebView2Loader.dll \
                 "$release"/build/webview2-com-sys*/out/"$cpu"/WebView2Loader.dll 2>/dev/null | head -1)
  cp "$loader" "$folder/"
  rm -f "/dist/social-centre-windows-$cpu.zip"
  (cd "$folder" && zip -q "/dist/social-centre-windows-$cpu.zip" ./*)
done
