#!/bin/bash
# grok-fleet runner: starts the shard once, survives sleep/restart, publishes the result.
D="$HOME/.fleet/$FLEET_JOB/$FLEET_SHARD"
mkdir -p "$D/state" "$D/out"
export FLEET_STATE_DIR="$D/state" FLEET_OUT_DIR="$D/out"
# Git Bash on Windows has /proc but its ps knows no -o, and it has no pkill: asked that way, a running job looked dead there and was started a second time next to itself.
line() { if [ -r "/proc/$1/cmdline" ]; then tr '\0' ' ' < "/proc/$1/cmdline"; else ps -ww -p "$1" -o command=; fi 2>/dev/null; }
alive() { [ -f "$D/pid" ] && line "$(cat "$D/pid")" | grep -qF "$D/cmd.sh"; }
stop() { if command -v pkill >/dev/null; then pkill -P "$1"; else for P in /proc/[0-9]*; do [ "$(cat "$P/ppid" 2>/dev/null)" = "$1" ] && kill "${P#/proc/}"; done; fi; kill "$1"; }
ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT" || exit 74
# A machine is used again and again: another run (tag before the dash) starts clean, a retry (after the dash) keeps its saved state.
WAS="$(cat "$D/tag" 2>/dev/null)"
if [ "$WAS" != "$FLEET_TAG" ]; then
  if alive; then stop "$(cat "$D/pid")" 2>/dev/null; fi
  rm -rf "$D/exit" "$D/exit.tmp" "$D/ended" "$D/began" "$D/pid" "$D/starts" "$D/log" "$D/ref" "$D/out" "/opt/cursor/artifacts/fleet/$FLEET_JOB/shard-$FLEET_SHARD" "$ROOT/artifacts/fleet/$FLEET_JOB/shard-$FLEET_SHARD"
  [ "${WAS%-*}" = "${FLEET_TAG%-*}" ] || rm -rf "$D/state"
  mkdir -p "$D/state" "$D/out"
  echo "$FLEET_TAG" > "$D/tag"
fi
[ "$1" = begin ] && { echo "FLEET_READY $FLEET_OUT_DIR"; exit 0; }
if [ ! -f "$D/exit" ] && ! alive; then
  if [ -n "$FLEET_REF" ] && [ ! -f "$D/ref" ]; then
    git fetch -q origin "$FLEET_REF" && git checkout -q --detach FETCH_HEAD || { echo "FLEET_SETUP_FAILED checkout $FLEET_REF"; exit 74; }
    git rev-parse HEAD > "$D/ref"
  fi
  echo $(( $(cat "$D/starts" 2>/dev/null || echo 0) + 1 )) > "$D/starts"
  [ -f "$D/began" ] || date +%s > "$D/began"
  nohup bash -c 'bash "$1" >> "$2/log" 2>&1; echo $? > "$2/exit.tmp"; mv "$2/exit.tmp" "$2/exit"' _ "$D/cmd.sh" "$D" >/dev/null 2>&1 &
  echo $! > "$D/pid"
fi
while [ ! -f "$D/exit" ]; do
  alive || { sleep 1; [ -f "$D/exit" ] || { echo "FLEET_INTERRUPTED run this script again"; exit 75; }; }
  sleep "${FLEET_TICK:-5}"
done
[ -f "$D/ended" ] || date +%s > "$D/ended"
R="{\"job\":\"$FLEET_JOB\",\"shard\":$FLEET_SHARD,\"exit\":$(cat "$D/exit"),\"starts\":$(cat "$D/starts"),\"seconds\":$(( $(cat "$D/ended") - $(cat "$D/began") )),\"commit\":\"$(cat "$D/ref" 2>/dev/null)\",\"tag\":\"$FLEET_TAG\",\"os\":\"$(uname -s)\"}"
for A in /opt/cursor/artifacts "$ROOT/artifacts"; do
  T="$A/fleet/$FLEET_JOB/shard-$FLEET_SHARD"
  mkdir -p "$T" 2>/dev/null || continue
  cp -R "$D/out/." "$T/" 2>/dev/null
  tail -c 200000 "$D/log" > "$T/log.txt"
  echo "$R" > "$T/result.json"
done
tail -n 20 "$D/log"
echo "FLEET_RESULT $R"
