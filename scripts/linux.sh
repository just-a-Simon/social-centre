#!/bin/sh
# Usage: scripts/linux.sh [arm64|amd64]    Needs Docker.
# Tests and builds dist/social-centre-linux-<cpu>, and a .deb and a .tar.gz of it
set -eu
cd "$(dirname "$0")/.."
cpu=${1:-arm64}
docker build -q --platform "linux/$cpu" -t "social-centre-linux:$cpu" -f scripts/linux.Dockerfile scripts >/dev/null
mkdir -p dist
docker run --rm --platform "linux/$cpu" -v "$PWD:/src:ro" -v "$PWD/dist:/dist" \
  -v "social-centre-linux-$cpu:/build" -e CARGO_TARGET_DIR=/build/target -e CARGO_HOME=/build/cargo \
  -e CARGO_BUILD_JOBS="${JOBS:-8}" "social-centre-linux:$cpu" sh scripts/linux-package.sh "$cpu"
