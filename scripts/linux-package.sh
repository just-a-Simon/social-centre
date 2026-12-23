#!/bin/sh
# Runs on Linux with the packages from linux.Dockerfile. Called by linux.sh and by CI.
set -eu
cpu=$1
out=${OUT:-/dist}
target=${CARGO_TARGET_DIR:-target}
cargo clippy --release --locked --all-targets -- -D warnings
cargo test --release --locked
cargo build --release --locked
root=$(mktemp -d)
install -Dm755 "$target/release/social-centre" "$root/usr/bin/social-centre"
install -Dm644 packaging/social-centre.desktop "$root/usr/share/applications/social-centre.desktop"
install -Dm644 assets/icon.png "$root/usr/share/icons/hicolor/512x512/apps/social-centre.png"
tar -czf "$out/social-centre-linux-$cpu.tar.gz" -C "$root" usr
mkdir "$root/DEBIAN"
chmod 755 "$root"
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
cat > "$root/DEBIAN/control" <<CONTROL
Package: social-centre
Version: $version
Architecture: $cpu
Maintainer: Social Centre <noreply@localhost>
Section: net
Priority: optional
Depends: libwebkit2gtk-4.1-0, libgtk-3-0, xdg-utils
Recommends: gstreamer1.0-plugins-good, gstreamer1.0-plugins-bad, gstreamer1.0-libav
Description: Messenger, Facebook, Instagram, X and TikTok in one window
CONTROL
dpkg-deb --root-owner-group --build "$root" "$out/social-centre-linux-$cpu.deb"
