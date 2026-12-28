#!/bin/sh
# Runs on Linux with the packages from linux.Dockerfile. Called by linux.sh and by CI.
set -eu
cpu=$1
out=${OUT:-/dist}
target=${CARGO_TARGET_DIR:-target}
cargo clippy --release --locked --all-targets -- -D warnings
# One of the tests opens a window.
xvfb-run -a cargo test --release --locked
cargo build --release --locked
cp "$target/release/social-centre" "$out/social-centre-linux-$cpu"
root=$(mktemp -d)
install -Dm755 "$target/release/social-centre" "$root/usr/bin/social-centre"
desktop=$root/usr/share/applications/social-centre.desktop
install -Dm644 packaging/social-centre.desktop "$desktop"
for file in src/i18n/*.json; do
  tag=$(basename "$file" .json)
  # The names of locales on Linux.
  case $tag in
    en-US) key=Comment ;;
    pt-PT) key='Comment[pt]' ;;
    zh-Hans) key='Comment[zh_CN]' ;;
    zh-Hant) key='Comment[zh_TW]' ;;
    *) key="Comment[$tag]" ;;
  esac
  text=$(sed -n 's/^ *"summary": "\(.*\)"$/\1/p' "$file")
  [ -n "$text" ] || { echo "No summary in $file" >&2; exit 1; }
  printf '%s=%s\n' "$key" "$text" >> "$desktop"
done
install -Dm644 assets/icon.png "$root/usr/share/icons/hicolor/512x512/apps/social-centre.png"
tar -czf "$out/social-centre-linux-$cpu.tar.gz" -C "$root" usr
mkdir "$root/DEBIAN"
chmod 755 "$root"
field() { sed -n "s/^$1 = \"\(.*\)\"/\1/p" Cargo.toml | head -1; }
cat > "$root/DEBIAN/control" <<CONTROL
Package: social-centre
Version: $(field version)
Architecture: $cpu
Maintainer: Social Centre <noreply@localhost>
Section: net
Priority: optional
Depends: libwebkit2gtk-4.1-0, libgtk-3-0, xdg-utils
Recommends: gstreamer1.0-plugins-good, gstreamer1.0-plugins-bad, gstreamer1.0-libav
Description: $(field description)
CONTROL
dpkg-deb --root-owner-group --build "$root" "$out/social-centre-linux-$cpu.deb"
