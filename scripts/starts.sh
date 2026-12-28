#!/usr/bin/env bash
# Usage: scripts/starts.sh <program> <folder with its data>
# Whether the program starts and goes on running. For CI: it uses the real folder of the user.
set -eu
log="$2/social-centre.log"
rm -f "$log"
"$1" &
program=$!
for _ in $(seq 40); do
  sleep 0.5
  grep -qs '"event":"app.started"' "$log" && break
done
# Long enough for the window and the engine.
sleep 6
cat "$log"
kill -0 "$program" || { echo "$1 has stopped" >&2; exit 1; }
kill "$program"
grep -q '"event":"app.started"' "$log"
! grep -E '"level":"ERROR"' "$log"
