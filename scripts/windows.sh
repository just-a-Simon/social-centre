#!/bin/sh
# Usage: scripts/windows.sh    Needs Docker.
# Cross-compiles dist/social-centre-windows-{x64,arm64}.zip
set -eu
cd "$(dirname "$0")/.."
docker build -q -t social-centre-windows -f scripts/windows.Dockerfile scripts >/dev/null
mkdir -p dist
docker run --rm -v "$PWD:/src:ro" -v "$PWD/dist:/dist" -v social-centre-windows:/build \
  -e CARGO_TARGET_DIR=/build/target -e CARGO_HOME=/build/cargo -e CARGO_BUILD_JOBS="${JOBS:-8}" \
  social-centre-windows sh scripts/windows-package.sh
