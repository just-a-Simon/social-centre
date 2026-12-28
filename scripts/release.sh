#!/bin/sh
# Publishes the files that this run of the workflow has built, as the version in Cargo.toml. Only for CI.
set -eu
cd "$(dirname "$0")/.."
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
# What is new: from the heading of this version to the next one.
notes=$(awk -v heading="## $version" '$0 == heading { on = 1; next } /^## / { on = 0 } on' CHANGELOG.md)
[ -n "$notes" ] || { echo "CHANGELOG.md says nothing about $version" >&2; exit 1; }
gh run download "$GITHUB_RUN_ID" --dir built
mkdir files
cp built/macos/social-centre-macos-* built/linux-*/social-centre-linux-* files/
for cpu in x64 arm64; do cp "built/windows-$cpu/social-centre.exe" "files/social-centre-windows-$cpu.exe"; done
cd files
sha256sum -- * > ../SHA256SUMS.txt
mv ../SHA256SUMS.txt .
ls -l
[ "$(ls | wc -l)" = 13 ] || { echo "Some files are missing" >&2; exit 1; }
gh release create "v$version" --repo "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --title "Social Centre $version" --notes "$notes" -- *
