# Runs ON the test box, started by run.sh. Every container and the network it makes carry the prefix
# lbp-ix-; nothing else on the box is named. A node, an index (electrs) and two containers that only hold
# addresses share a network that leads nowhere outside. "The backup" below does what the practice
# network's nightly backup does to the node's neighbours: several containers are down at once, and the
# node is started while more than one address is free.
# Part 1 starts electrs the old way and shows the failure. Part 2 starts it through run-electrs.sh.
# Its last line counts the checks that passed and failed; it exits with the number that failed.
set -u
DIR=$1; NODE_IMAGE=$2; INDEX_IMAGE=$3; ELECTRS_ARGS=$4
NET=lbp-ix-net; NODE=lbp-ix-node; INDEX=lbp-ix-index; A=lbp-ix-a; B=lbp-ix-b; TWIN=lbp-ix-twin; BROKEN=lbp-ix-broken; ONCE=lbp-ix-once
ME="$(id -u):$(id -g)"
pass=0; fail=0
log() { echo "$(date -u +%H:%M:%S) $*"; }
ok() { pass=$((pass + 1)); log "ok: $1"; }
bad() { fail=$((fail + 1)); log "FAILED: $1"; }
expect() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (found: $2, wanted: $3)"; fi; }
cli() { docker exec "$NODE" bitcoin-cli -regtest -datadir=/data/bitcoin "$@"; }
address() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$1"; }
node_height() { cli getblockcount 2>/dev/null; }
index_height() { docker exec "$INDEX" curl -s -m 3 http://127.0.0.1:3000/blocks/tip/height 2>/dev/null; }
mine() { cli generatetodescriptor "$1" "raw(6a)" >/dev/null; }   # blocks that pay nobody, as the producer's
wait_node() { for _ in $(seq 1 120); do node_height >/dev/null && return 0; sleep 0.5; done; return 1; }
level_within() {   # <seconds>: true as soon as the index is at the node's height; says how long it took
  for i in $(seq 1 "$1"); do
    if [ -n "$(index_height)" ] && [ "$(index_height)" = "$(node_height)" ]; then TOOK=$i; return 0; fi
    sleep 1
  done
  TOOK="more than $1"; return 1
}
electrs_pid() {   # the electrs process inside the index container
  docker exec "$INDEX" sh -c 'for d in /proc/[0-9]*; do [ "$(cat "$d/comm" 2>/dev/null)" = electrs ] && echo "${d#/proc/}"; done' 2>/dev/null | head -n 1
}
started() { docker inspect -f '{{.State.StartedAt}} restarts {{.RestartCount}}' "$1"; }
lines() { docker logs "$INDEX" 2>&1 | grep -c "$1"; }
restart_three() {   # stops the two fillers and the node, then starts all three in the order given
  docker stop -t 1 "$A" "$B" >/dev/null
  docker stop -t 60 "$NODE" >/dev/null
  for c in "$@"; do
    docker start "$c" >/dev/null
    [ "$c" != "$NODE" ] || wait_node
  done
}
the_backup() { restart_three "$NODE" "$A" "$B"; }   # the order of ops/backup/backup.sh: the node first
a_reboot() { restart_three "$A" "$B" "$NODE"; }     # one way a reboot can deal the addresses: the node last
INDEX_RUN="docker run -d --pull never --name $INDEX --network $NET --restart unless-stopped --user $ME --memory 1g -v $DIR/data:/data/bitcoin:ro -v $DIR/index:/data/electrs"
THROUGH_SCRIPT="--entrypoint /bin/sh -e NODE_RPC=$NODE:18443 -v $DIR/run-electrs.sh:/electrs/run-electrs.sh:ro"
index_old_way() { $INDEX_RUN "$INDEX_IMAGE" $ELECTRS_ARGS --daemon-rpc-addr="$NODE:18443" >/dev/null; }
index_new_way() { $INDEX_RUN $THROUGH_SCRIPT "$INDEX_IMAGE" /electrs/run-electrs.sh $ELECTRS_ARGS >/dev/null; }
cleanup() { docker rm -f "$INDEX" "$NODE" "$A" "$B" "$TWIN" "$BROKEN" "$ONCE" >/dev/null 2>&1; docker network rm "$NET" >/dev/null 2>&1; }
trap cleanup EXIT
cleanup

# --- the stage: the fillers take the two lowest addresses, then the node, then the index
docker network create --internal "$NET" >/dev/null || { log "could not make the network"; exit 1; }
SUBNET=$(docker network inspect -f '{{(index .IPAM.Config 0).Subnet}}' "$NET")
for c in "$A" "$B"; do docker run -d --pull never --name "$c" --network "$NET" --entrypoint sleep "$NODE_IMAGE" infinity >/dev/null; done
docker run -d --pull never --name "$NODE" --network "$NET" --user "$ME" --memory 1g -e MALLOC_ARENA_MAX=1 \
  -v "$DIR/data:/data/bitcoin" -v "$DIR/bitcoin.conf:/data/bitcoin/bitcoin.conf:ro" --entrypoint bitcoind \
  "$NODE_IMAGE" -conf=/data/bitcoin/bitcoin.conf -datadir=/data/bitcoin -rpcallowip="$SUBNET" >/dev/null
wait_node || { log "the node did not come up"; exit 1; }
mine 110
log "stage: Docker $(docker version -f '{{.Server.Version}}'), $(docker run --rm --pull never --name "$ONCE" --network none --entrypoint /bin/electrs "$INDEX_IMAGE" --version 2>&1 | head -n 1); node at $(address "$NODE"), fillers at $(address "$A") and $(address "$B")"
log "electrs is started with: $ELECTRS_ARGS"

# --- Part 1: electrs started the old way, with the node's name
log "== part 1: electrs started the old way"
index_old_way
if level_within 90; then ok "old way: the index reaches the node's height ($(node_height)) after its first start ($TOOK s)"; else bad "old way: the index did not reach the node's height"; fi
before=$(address "$NODE")
the_backup
after=$(address "$NODE")
if [ -n "$after" ] && [ "$before" != "$after" ]; then ok "the backup's restarts moved the node from $before to $after (the index is at $(address "$INDEX"))"; else bad "the node kept its address ($before): the failure is not reproduced"; fi
stuck_at=$(index_height)
mine 5
sleep 45
expect "the node itself goes on: 5 more blocks" "$(node_height)" "$((stuck_at + 5))"
expect "old way: 45 s later the index still stands at $stuck_at (the failure of December 23, 2026)" "$(index_height)" "$stuck_at"
docker rm -f "$INDEX" >/dev/null

# --- Part 2: electrs started through run-electrs.sh, on the same index data
log "== part 2: electrs started through run-electrs.sh"
index_new_way
if level_within 90; then ok "new way: started on the same data, the index finds the node where it is now and catches up ($TOOK s)"; else bad "new way: the index did not catch up after its start"; fi
expect "the script says where it found the node" "$(lines "the node is at $(address "$NODE"): starting electrs")" 1
expect "inside the container the name is looked up the way the script does it" "$(docker exec "$INDEX" getent ahostsv4 "$NODE" | awk '{print $1; exit}')" "$(address "$NODE")"
began=$(started "$INDEX"); own=$(address "$INDEX")

# a reboot deals the addresses anew: the node ends above its neighbours
pid1=$(electrs_pid); before=$(address "$NODE")
a_reboot
after=$(address "$NODE")
if [ -n "$after" ] && [ "$before" != "$after" ]; then ok "dealt anew, the node moved from $before to $after"; else bad "the node kept its address ($before)"; fi
mine 5
if level_within 40; then ok "new way: the index found the node again by itself and is level ($TOOK s after the new blocks)"; else bad "new way: the index did not find the node again ($(index_height) against $(node_height))"; fi
expect "the script says the node moved" "$(lines "the node moved from $before to $after")" 1
pid2=$(electrs_pid)
if [ -n "$pid1" ] && [ -n "$pid2" ] && [ "$pid1" != "$pid2" ]; then ok "electrs runs as a new process ($pid1 before, $pid2 now)"; else bad "electrs was not started again ($pid1, $pid2)"; fi

# and then the backup, in its own order, moves the node once more: the night of December 23
before=$after
the_backup
after=$(address "$NODE")
if [ -n "$after" ] && [ "$before" != "$after" ]; then ok "the backup's restarts moved the node again, from $before to $after"; else bad "the node kept its address ($before)"; fi
mine 5
if level_within 40; then ok "new way: level again after the backup's move ($TOOK s after the new blocks)"; else bad "new way: the index did not find the node after the backup's move ($(index_height) against $(node_height))"; fi
expect "the script says so, once more" "$(lines "the node moved from $before to $after")" 1
expect "the container itself was never restarted" "$(started "$INDEX")" "$began"
expect "the index kept its own address" "$(address "$INDEX")" "$own"
pid3=$(electrs_pid)
if [ -n "$pid3" ] && [ "$pid2" != "$pid3" ]; then ok "electrs runs as a new process again ($pid3)"; else bad "electrs was not started again ($pid2, $pid3)"; fi

# the node restarted alone comes back where it was: electrs must be left alone
docker stop -t 60 "$NODE" >/dev/null; sleep 12; docker start "$NODE" >/dev/null; wait_node
expect "restarted alone, the node is back at the same address" "$(address "$NODE")" "$after"
mine 3
if level_within 40; then ok "the index follows again after the node was away for a while ($TOOK s)"; else bad "the index did not follow after the node's own restart"; fi
expect "electrs was left running through that (same process)" "$(electrs_pid)" "$pid3"
expect "and the script saw no move" "$(lines "the node moved from")" 2

# a second container answers to the node's name while the node is where it was: electrs must be left alone
docker run -d --pull never --name "$TWIN" --network "$NET" --network-alias "$NODE" --entrypoint sleep "$NODE_IMAGE" infinity >/dev/null
for _ in $(seq 1 60); do [ "$(lines "electrs is left alone")" -ge 1 ] && break; sleep 1; done
sleep 6
expect "two containers answer to the node's name: the script says it leaves electrs alone" "$(lines "also leads to $(address "$TWIN"), but the node still answers at $after: electrs is left alone")" 1
expect "and electrs was left running (same process, no move)" "$(electrs_pid) $(lines "the node moved from")" "$pid3 2"
docker rm -f "$TWIN" >/dev/null

# Docker stops and starts the index
t0=$(date +%s); docker stop -t 10 "$INDEX" >/dev/null; took=$(( $(date +%s) - t0 ))
if [ "$took" -lt 8 ]; then ok "docker stop: the index stops in $took s"; else bad "docker stop took $took s (it was killed at 10)"; fi
expect "it ended on the signal the script passed on, not by being killed" "$(docker inspect -f '{{.State.ExitCode}}' "$INDEX")" 0
docker start "$INDEX" >/dev/null; mine 2
if level_within 60; then ok "started again, the index is level ($TOOK s)"; else bad "the index did not come back after docker start"; fi

# electrs dies by itself: the script ends, and Docker's restart rule starts the container again
count=$(docker inspect -f '{{.RestartCount}}' "$INDEX"); doomed=$(electrs_pid); run=$(docker inspect -f '{{.State.StartedAt}}' "$INDEX")
[ -n "$doomed" ] && docker exec "$INDEX" sh -c "kill -KILL $doomed"   # the image has no kill program of its own: the shell's
sleep 4; mine 2
# (a container that is started again counts its processes from 1 again, so the process number proves nothing here)
if level_within 60 && [ -n "$doomed" ] && [ "$(docker inspect -f '{{.State.StartedAt}}' "$INDEX")" != "$run" ]; then ok "electrs killed: the container started anew and the index is level again ($TOOK s)"; else bad "the index did not come back after electrs was killed (process $doomed; container started $run, now $(docker inspect -f '{{.State.StartedAt}}' "$INDEX"))"; fi
expect "the script said that electrs ended by itself, killed" "$(lines "electrs ended by itself (exit code 137)")" 1
expect "the container was started again by Docker's restart rule, once" "$(docker inspect -f '{{.RestartCount}}' "$INDEX")" "$((count + 1))"

# started while the node is away: the script waits, it does not give up
docker stop -t 60 "$NODE" >/dev/null
docker restart -t 10 "$INDEX" >/dev/null; count=$(docker inspect -f '{{.RestartCount}}' "$INDEX"); sleep 8
expect "node away: the index container waits" "$(docker inspect -f '{{.State.Status}} {{.RestartCount}}' "$INDEX")" "running $count"
if [ "$(lines "leads nowhere yet: waiting for the node")" -ge 1 ]; then ok "the script says it is waiting for the node"; else bad "the script did not say it was waiting"; fi
t0=$(date +%s); docker stop -t 10 "$INDEX" >/dev/null; took=$(( $(date +%s) - t0 ))
expect "stopped while waiting: it ends cleanly (in $took s)" "$(docker inspect -f '{{.State.ExitCode}}' "$INDEX")" 0
docker start "$INDEX" >/dev/null; sleep 3
docker start "$NODE" >/dev/null; wait_node; mine 2
if level_within 60; then ok "the node came back: the index started and is level ($TOOK s)"; else bad "the index did not start after the node came back"; fi

# an electrs that cannot be started must not leave a container that looks alive with nothing in it
docker run -d --pull never --name "$BROKEN" --network "$NET" --restart unless-stopped --user "$ME" -e ELECTRS=/nonexistent/electrs $THROUGH_SCRIPT "$INDEX_IMAGE" /electrs/run-electrs.sh --network=regtest >/dev/null
sleep 12
tries=$(docker inspect -f '{{.RestartCount}}' "$BROKEN")
if [ "$tries" -ge 3 ]; then ok "an electrs that cannot be started: the script ends each time and Docker tries again ($tries times in 12 s)"; else bad "an electrs that cannot be started left the container sitting (restarts: $tries)"; fi
docker rm -f "$BROKEN" >/dev/null

# wrong settings are refused in plain words
out=$(docker run --rm --pull never --name "$ONCE" --network none $THROUGH_SCRIPT "$INDEX_IMAGE" /electrs/run-electrs.sh --network=regtest --daemon-rpc-addr=x:1 2>&1); code=$?
expect "a command that still names the node's address is refused" "$code $(printf '%s' "$out" | grep -c 'leave --daemon-rpc-addr out')" "64 1"
out=$(docker run --rm --pull never --name "$ONCE" --network none --entrypoint /bin/sh -e NODE_RPC=nodename -v "$DIR/run-electrs.sh:/electrs/run-electrs.sh:ro" "$INDEX_IMAGE" /electrs/run-electrs.sh --network=regtest 2>&1); code=$?
expect "a node setting without a port is refused" "$code $(printf '%s' "$out" | grep -c 'NODE_RPC must')" "64 1"

log "the script's own lines in the index's log:"
docker logs "$INDEX" 2>&1 | grep ' index: ' | tail -n 14 | sed 's/^/     /'
log "== done: $pass passed, $fail failed"
exit "$fail"
