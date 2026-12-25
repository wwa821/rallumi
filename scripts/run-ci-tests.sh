#!/bin/bash
# Run the Node test suite so a leftover child cannot pin the GitHub Actions
# step open. Test output goes to a file, the suite runs in its own session,
# and this script always reaps that process group before printing the log.
set -u

limit_seconds=180
log_file="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/rallumi-ci-npm-test.log"
rm -f "$log_file"

dump_processes() {
  echo "processes:"
  ps -ax -o pid,ppid,pgid,stat,etime,command
}

group_alive() {
  kill -0 "-$pgid" 2>/dev/null
}

kill_group() {
  kill "-$1" "-$pgid" 2>/dev/null || true
}

# New session: descendants inherit the log file, not the Actions step pipe.
python3 -c 'import os, sys; os.setsid(); os.execvp(sys.argv[1], sys.argv[1:])' \
  node --test --test-timeout=90000 --test-force-exit --test-reporter=spec \
  tests/*.test.mjs scripts/*.test.mjs \
  >"$log_file" 2>&1 &
pid=$!
pgid=$pid

elapsed=0
timed_out=0
while kill -0 "$pid" 2>/dev/null; do
  state=$(ps -p "$pid" -o stat= 2>/dev/null | tr -d '[:space:]')
  case "$state" in
    Z*|"") break ;;
  esac
  if [ "$elapsed" -ge "$limit_seconds" ]; then
    timed_out=1
    echo "npm test still running after ${elapsed}s"
    dump_processes
    break
  fi
  sleep 1
  elapsed=$((elapsed + 1))
done

if group_alive; then
  echo "cleaning leftover processes in test process group $pgid"
  dump_processes
  kill_group TERM
  sleep 1
  kill_group KILL
fi

wait "$pid" 2>/dev/null
status=$?

echo "----- npm test output -----"
cat "$log_file" || true
echo "----- end npm test output -----"

if [ "$timed_out" -eq 1 ]; then
  exit 1
fi
exit "$status"
