#!/bin/sh
# Starts electrs, the index the wallet and the explorer read, and keeps it
# pointed at the node.
#
# electrs looks the node's address up once, when it starts. A container's
# address can change when it is stopped and started: Docker hands out the
# lowest free address on the network, so when several containers are down
# together (the nightly backup stops the node, the bots and the block producer)
# the node can come back at an address another one had. electrs then keeps
# knocking on the old address and says nothing: the node goes on making blocks
# and the index stands still. That happened on December 23, 2026, the night
# after a reboot had dealt the addresses anew.
#
# So this script looks the node's name up itself, hands electrs the address,
# and looks again every few seconds. When the name leads to another address,
# nothing answers any more at the old one and the node answers at the new one,
# it stops electrs and starts it again there, inside the same container, so
# the index keeps its own address. While the node is away its name leads
# nowhere and nothing is done: electrs finds the node again by itself when it
# comes back where it was.
#
# Everything after the script's name goes to electrs unchanged. Settings:
#   NODE_RPC        the node's name and RPC port (default bitcoind:18443)
#   CHECK_SECONDS   how often the name is looked up again (default 5)
#   ELECTRS         the program to start (default /bin/electrs)
#
# The container keeps running the copy of this file it was started with:
# after changing it, `docker compose restart electrs`.
set -u
NODE_RPC=${NODE_RPC:-bitcoind:18443}
CHECK_SECONDS=${CHECK_SECONDS:-5}
ELECTRS=${ELECTRS:-/bin/electrs}
host=${NODE_RPC%:*}
port=${NODE_RPC##*:}

say() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) index: $*"; }

case "$NODE_RPC" in
  *:*) ;;
  *) say "NODE_RPC must be a name and a port, like bitcoind:18443"; exit 64 ;;
esac
case "$port" in
  ''|*[!0-9]*) say "NODE_RPC must end in a port number, like bitcoind:18443"; exit 64 ;;
esac
[ -n "$host" ] || { say "NODE_RPC must begin with the node's name, like bitcoind:18443"; exit 64; }
for arg in "$@"; do
  case "$arg" in
    --daemon-rpc-addr*)
      say "leave --daemon-rpc-addr out of the command: this script sets it"
      exit 64 ;;
  esac
done

# The node's address now (IPv4), or nothing while its name leads nowhere.
node_address() {
  getent ahostsv4 "$host" 2>/dev/null |
    awk '$1 ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ { print $1; exit }'
}

# Does anything answer HTTP on the node's port at this address? The node does,
# also without a password and while it is still loading. Without curl the
# question cannot be asked, and a changed address alone decides.
if command -v curl >/dev/null 2>&1; then
  answers() { curl -s -o /dev/null -m 3 "http://$1:$port/" 2>/dev/null; }
  gone() { ! answers "$1"; }
else
  say "curl is not in this image: a changed address is acted on without asking the node's port"
  answers() { return 0; }
  gone() { return 0; }
fi

pid=""
stopping=0
moved=0
# Docker stops the container by sending this script a signal: pass it on.
trap 'stopping=1; [ -z "$pid" ] || kill -TERM "$pid" 2>/dev/null' TERM INT
# The watcher below says so before it stops electrs for a move.
trap 'moved=1' USR1

while :; do
  addr=$(node_address)
  told=0
  while [ -z "$addr" ]; do
    [ "$stopping" = 0 ] || exit 0
    [ "$told" = 1 ] || { say "the name $host leads nowhere yet: waiting for the node"; told=1; }
    sleep 2
    addr=$(node_address)
  done
  [ "$stopping" = 0 ] || exit 0

  say "the node is at $addr: starting electrs"
  moved=0
  "$ELECTRS" "$@" --daemon-rpc-addr="$addr:$port" &
  pid=$!

  # The watcher: looks the name up again and stops electrs when the node moved.
  (
    trap - TERM INT USR1
    noted=""
    while :; do
      sleep "$CHECK_SECONDS"
      now=$(node_address)
      [ -n "$now" ] && [ "$now" != "$addr" ] || continue
      if answers "$addr"; then
        # The node still answers where electrs has it: something else answers
        # to its name as well. Starting electrs again would gain nothing.
        [ "$noted" = "also:$now" ] || say "the name $host also leads to $now, but the node still answers at $addr: electrs is left alone"
        noted="also:$now"
        continue
      fi
      if gone "$now"; then
        [ "$noted" = "wait:$now" ] || say "the name $host now leads to $now, where nothing answers yet: waiting"
        noted="wait:$now"
        continue
      fi
      say "the node moved from $addr to $now: stopping electrs to start it again there"
      kill -USR1 "$$" 2>/dev/null
      kill -TERM "$pid" 2>/dev/null
      waited=0
      while kill -0 "$pid" 2>/dev/null; do
        sleep 1
        waited=$((waited + 1))
        if [ "$waited" -ge 30 ]; then
          say "electrs did not stop in 30 s: killing it"
          kill -KILL "$pid" 2>/dev/null
          break
        fi
      done
      exit 0
    done
  ) &
  watcher=$!

  # Wait for electrs to end. A signal to this script cuts the wait short while
  # electrs still runs, so wait again until it is really gone. A stop signal
  # can be lost in the instant electrs is started (it arrives before the
  # program is there to hear it), so once this script is stopping, a helper
  # repeats the signal every second until electrs is gone.
  code=0
  nagger=""
  while :; do
    if [ "$stopping" = 1 ] && [ -z "$nagger" ]; then
      (
        trap - TERM INT USR1
        while kill -0 "$pid" 2>/dev/null; do
          kill -TERM "$pid" 2>/dev/null
          sleep 1
        done
      ) &
      nagger=$!
    fi
    wait "$pid"
    code=$?
    kill -0 "$pid" 2>/dev/null || break
  done
  pid=""
  # KILL, not TERM: a helper that was started a moment ago can still lose a
  # signal it is able to catch, and this script would then wait for it for good.
  kill -KILL "$watcher" 2>/dev/null
  wait "$watcher" 2>/dev/null
  if [ -n "$nagger" ]; then
    kill -KILL "$nagger" 2>/dev/null
    wait "$nagger" 2>/dev/null
  fi

  if [ "$stopping" = 1 ]; then
    say "stopped"
    exit 0
  fi
  if [ "$moved" = 1 ]; then
    continue   # the watcher stopped electrs for a move: start again where the node is
  fi
  say "electrs ended by itself (exit code $code)"
  [ "$code" -ne 0 ] || code=1
  exit "$code"
done
