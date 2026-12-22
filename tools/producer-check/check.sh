# Runs INSIDE the throwaway container run.sh makes. Runs the real ops/producer/producer.sh against a
# node of its own, a block a second, and checks what it does: who each block pays, what happens to a
# payment that arrives while an empty block is made, and how many blocks an unclean stop of the node
# costs. Its last line counts the checks that passed and failed; it exits with the number that failed.
set -u
DIR=$1
D=$DIR/data
cli() { bitcoin-cli -datadir="$D" "$@"; }
tcli() { cli -rpcwallet=treasury "$@"; }
log() { echo "$(date -u +%H:%M:%S) $*"; }
pid() { cat "$D/regtest/bitcoind.pid" 2>/dev/null; }
height() { cli getblockcount; }
field() { sed -n "s/.*\"$1\": *\"\{0,1\}\([^\",]*\)\"\{0,1\},\{0,1\}\$/\1/p" | head -n 1; }   # one value out of bitcoin-cli's JSON
txcount() { tcli getwalletinfo | field txcount; }
utxos() { cli gettxoutsetinfo none | field txouts; }

start_node() {  # extra words go to bitcoind; waits until it answers
  bitcoind -datadir="$D" -daemon "$@" >/dev/null
  for _ in $(seq 1 600); do
    cli getblockcount >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  log "the node did not come up"; return 1
}
stop_node() {  # a clean stop: waits until the process is gone
  p=$(pid)
  cli stop >/dev/null
  while kill -0 "$p" 2>/dev/null; do sleep 0.2; done
}
kill_node() {  # an unclean stop: the process is killed outright, as the kernel does when memory runs out
  p=$(pid)
  kill -9 "$p"
  while kill -0 "$p" 2>/dev/null; do sleep 0.2; done
}
CHAIN=5200   # the test chain's length: past block 4,950, where regtest's reward ends
BASE=$(( $(date +%s) - CHAIN / 6 - 600 ))
mine_to() {  # <height>: blocks paid to the treasury wallet, a new address every 100, the way
  # ops/reset-chain.sh makes the practice chain. The node's clock is held back and stepped forward so
  # that no block is stamped ahead of it (a block's time goes up a second about every six blocks).
  mined=$(height)
  while [ "$mined" -lt "$1" ]; do
    n=100; [ $(($1 - mined)) -ge 100 ] || n=$(($1 - mined))
    cli setmocktime $(( BASE + mined / 6 )) >/dev/null
    a=$(tcli getnewaddress setup bech32)
    cli generatetoaddress "$n" "$a" >/dev/null
    mined=$((mined + n))
  done
  cli setmocktime 0 >/dev/null
}

PASS=0; FAIL=0
ok() { PASS=$((PASS + 1)); log "PASS: $*"; }
bad() { FAIL=$((FAIL + 1)); log "FAIL: $*"; }
check() { if [ "$1" = "$2" ]; then ok "$3 [$1]"; else bad "$3: got [$1], wanted [$2]"; fi; }
kind() {  # of the block at height $1: "nobody:<value>" when its first coinbase output is an OP_RETURN, else "paid:<value>"
  j=$(cli getblock "$(cli getblockhash "$1")" 2)
  v=$(printf '%s' "$j" | grep -m1 '"value"' | tr -d ' ,' | cut -d: -f2)
  t=$(printf '%s' "$j" | grep -m1 '"type"' | tr -d ' ",' | cut -d: -f2)
  if [ "$t" = nulldata ]; then echo "nobody:$v"; else echo "paid:$v"; fi
}
kinds() { for h in $(seq "$1" "$2"); do kind "$h"; done | sort -u | tr '\n' ';'; }
PRODUCER=""
start_producer() { env PRODUCER_RPC_PASSWORD=test-only "$@" sh "$DIR/producer.sh" >> "$DIR/producer.log" 2>&1 & PRODUCER=$!; sleep 0.5; }
stop_producer() { [ -z "$PRODUCER" ] || { kill "$PRODUCER" 2>/dev/null; wait "$PRODUCER" 2>/dev/null; PRODUCER=""; }; }
confirmed_at() {  # waits for the payment $1 to be in a block; prints that block's height
  for _ in $(seq 1 40); do
    b=$(tcli gettransaction "$1" | field blockhash)
    [ -z "$b" ] || { cli getblock "$b" 1 | field height; return 0; }
    sleep 0.5
  done
  echo none
}

# While the chain is made the wallet does not wait for the disk and the node skips the self-checks a
# regtest node runs after every block (Core's switches for tests). Every check below runs without them.
BUILD="-unsafesqlitesync -checkblockindex=0 -checkmempool=0"
log "== a young chain: 200 blocks, where a block's reward is still 25 coins"
start_node $BUILD || exit 99
cli setmocktime "$BASE" >/dev/null
cli -named createwallet wallet_name=treasury load_on_startup=true >/dev/null
mine_to 200
stop_node; start_node -debug=coindb || exit 99
h0=$(height)
start_producer INTERVAL=1
sleep 5
stop_producer
h1=$(height)
check "$(kinds $((h0 + 1)) "$h1")" "paid:25.00000000;" "below block 4,950 every block is paid to the treasury, reward and all ($((h1 - h0)) blocks)"

log "== the chain grown to the practice network's first days: 5,200 blocks, the reward long since zero"
stop_node; start_node $BUILD || exit 99
mine_to "$CHAIN"
stop_node; start_node -debug=coindb || exit 99
X=$(tcli getnewaddress probe bech32)
log "ready: height $(height), treasury holds $(tcli getbalance), wallet transactions $(txcount)"

log "== A. no payments wait: every block pays nobody"
n0=$(txcount); u0=$(utxos); h0=$(height)
start_producer INTERVAL=1
sleep 8
h1=$(height)
[ $((h1 - h0)) -ge 5 ] && ok "blocks are made: $((h1 - h0)) in 8 s" || bad "only $((h1 - h0)) blocks in 8 s"
check "$(kinds $((h0 + 1)) "$h1")" "nobody:0.00000000;" "every one of them pays an empty OP_RETURN worth nothing"
check "$(txcount)" "$n0" "the wallet gained no transaction"
check "$(utxos)" "$u0" "the chain's set of unspent outputs did not grow"

log "== B. a payment waits: the next block is paid to the treasury and brings the fee home"
n0=$(txcount)
txid=$(tcli -named sendtoaddress address="$X" amount=0.001 fee_rate=5)
fee=$(tcli gettransaction "$txid" | field fee)
at=$(confirmed_at "$txid")
check "$(kind "$at")" "paid:${fee#-}" "the block that took the payment pays exactly its fee to a treasury address"
check "$(txcount)" "$((n0 + 2))" "the wallet gained two transactions: the payment and that one coinbase"
sleep 3
check "$(kind "$(height)")" "nobody:0.00000000" "the blocks after it pay nobody again"
check "$(cli getmempoolinfo | field size)" "0" "nothing is left waiting"

log "== C. a payment arrives while an empty block is being made: it keeps its fee and waits one block"
stop_producer
txid=$(tcli -named sendtoaddress address="$X" amount=0.001 fee_rate=5)
fee=$(tcli gettransaction "$txid" | field fee)
cli generateblock "raw(6a)" '[]' >/dev/null
check "$(cli getblock "$(cli getbestblockhash)" 1 | field nTx)" "1" "the empty block holds its coinbase and nothing else"
check "$(cli getmempoolinfo | field size)" "1" "the payment is still waiting, with its fee"
start_producer INTERVAL=1
at=$(confirmed_at "$txid")
check "$(kind "$at")" "paid:${fee#-}" "the producer's next block takes it and pays the fee to the treasury"
stop_producer
txid=$(tcli -named sendtoaddress address="$X" amount=0.001 fee_rate=5)
cli generatetodescriptor 1 "raw(6a)" >/dev/null
log "   for comparison, generatetodescriptor in the same moment takes the payment in and pays its fee to nobody: $(kind "$(height)")"

log "== C2. the same moment through the producer itself: a payment arrives between its look at the waiting list and its block"
# A stand-in named bitcoin-cli goes first in the producer's PATH. It passes every call on to the real one
# and, once, right after the producer has been told that nothing waits, sends a payment.
mkdir -p "$DIR/race"
REAL=$(command -v bitcoin-cli)
cat > "$DIR/race/bitcoin-cli" <<EOF
#!/bin/sh
out=\$("$REAL" "\$@"); rc=\$?
case " \$* " in
  *" getmempoolinfo "*)
    if [ \$rc -eq 0 ] && [ ! -e "$DIR/race/done" ]; then
      : > "$DIR/race/done"
      "$REAL" -datadir="$D" -rpcwallet=treasury -named sendtoaddress address="$X" amount=0.001 fee_rate=5 > "$DIR/race/txid" 2>&1
    fi ;;
esac
printf '%s\\n' "\$out"
exit \$rc
EOF
chmod +x "$DIR/race/bitcoin-cli"
check "$(cli getmempoolinfo | field size)" "0" "nothing waits when the producer starts"
h0=$(height)
start_producer PATH="$DIR/race:$PATH" INTERVAL=1
for _ in $(seq 1 20); do [ -s "$DIR/race/txid" ] && break; sleep 0.5; done
txid=$(cat "$DIR/race/txid" 2>/dev/null)
at=$(confirmed_at "$txid")
stop_producer
fee=$(tcli gettransaction "$txid" | field fee)
check "$(cli getblock "$(cli getblockhash $((h0 + 1)))" 1 | field nTx)" "1" "the block the producer made in that moment holds its coinbase and nothing else"
check "$(kind $((h0 + 1)))" "nobody:0.00000000" "and pays nobody"
check "$at" "$((h0 + 2))" "the payment is in the very next block"
check "$(kind "$at")" "paid:${fee#-}" "which pays its fee to the treasury"

log "== D. unclean stops with the producer running (it saves after every block)"
check "$(grep -c -E 'mining failed|saving failed' "$DIR/producer.log")" "0" "up to here the producer logged no failed block and no failed save"
start_producer INTERVAL=1
times_lost=0; worst=0
for round in 1 2 3 4 5 6; do
  sleep $((2 + round % 3))
  h0=$(height); below=$(cli getblockhash $((h0 - 1))); top=$(cli getblockhash "$h0")
  kill_node
  sleep 2
  start_node -debug=coindb || exit 99
  now_below=$(cli getblockhash $((h0 - 1)) 2>/dev/null || echo gone)
  now_top=$(cli getblockhash "$h0" 2>/dev/null || echo gone)
  if [ "$now_below" != "$below" ]; then lost="more than one"; worst=99
  elif [ "$now_top" = "$top" ]; then lost=0
  else lost=1; times_lost=$((times_lost + 1)); [ "$worst" -ge 1 ] || worst=1; fi
  log "   round $round: killed at height $h0 | blocks lost: $lost"
done
[ "$worst" -le 1 ] && ok "six unclean stops: never more than the one newest block lost (it was lost $times_lost times of 6)" || bad "an unclean stop lost more than one block"
sleep 4; h=$(height); sleep 3
[ "$(height)" -gt "$h" ] && ok "the producer goes on by itself once the node is back" || bad "the producer did not go on"
[ "$(grep -c 'mining failed' "$DIR/producer.log")" -ge 1 ] && ok "while the node was away it wrote 'mining failed' lines" || bad "no 'mining failed' line while the node was away"
F0=$(grep -c -E 'mining failed|saving failed' "$DIR/producer.log")   # failures up to here belong to the six unclean stops

log "== E. the same with saving turned off (SAVE_EVERY=0): what an unclean stop cost before"
stop_producer; stop_node; start_node -debug=coindb || exit 99
h0=$(height)
start_producer INTERVAL=1 SAVE_EVERY=0
sleep 10
h1=$(height); kill_node; stop_producer; start_node -debug=coindb || exit 99
[ "$h1" -gt "$h0" ] && ok "with saving off the producer still makes blocks ($((h1 - h0)) in 10 s)" || bad "no block was made with saving off"
check "$(height)" "$h0" "without saving, all $((h1 - h0)) blocks made since the last clean stop are gone"
F1=$(grep -c -E 'mining failed|saving failed' "$DIR/producer.log")   # the kill in E may add one failure line as well

log "== F. the producer starts while the wallet is not loaded and a payment waits"
txid=$(tcli -named sendtoaddress address="$X" amount=0.001 fee_rate=5)
cli unloadwallet treasury >/dev/null
check "$(cli listwallets | tr -d '[] \n')" "" "the treasury wallet is not loaded"
start_producer INTERVAL=1
sleep 4
check "$(cli listwallets | tr -d '[] \n"')" "treasury" "the producer loaded it at its start"
at=$(confirmed_at "$txid")
[ "$at" != none ] && ok "and the waiting payment was taken into block $at ($(kind "$at"))" || bad "the waiting payment was not confirmed"

log "== G. the wallet is unloaded while the producer runs"
cli unloadwallet treasury >/dev/null
h0=$(height); sleep 4
[ "$(height)" -gt "$h0" ] && ok "empty blocks keep coming without the wallet ($(( $(height) - h0 )) in 4 s)" || bad "blocks stopped when the wallet was unloaded"
cli loadwallet treasury >/dev/null

log "== H. the old way on request (EMPTY_BLOCKS_PAY=treasury), a new address every 2 paid blocks"
stop_producer
n0=$(txcount); h0=$(height); a0=$(grep -c ' fees go to bcrt1' "$DIR/producer.log")
start_producer INTERVAL=1 EMPTY_BLOCKS_PAY=treasury ROTATE=2
sleep 7
stop_producer
h1=$(height)
check "$(kinds $((h0 + 1)) "$h1")" "paid:0.00000000;" "every block pays the treasury an empty coin, as before the change"
check "$(txcount)" "$((n0 + h1 - h0))" "the wallet gained one transaction per block"
a=$(( $(grep -c ' fees go to bcrt1' "$DIR/producer.log") - a0 ))
want=$(( (h1 - h0 + 1) / 2 ))
[ "$a" -ge "$want" ] && [ "$a" -le $((want + 1)) ] && ok "a new address after every 2 paid blocks ($a addresses for $((h1 - h0)) blocks)" || bad "$a addresses for $((h1 - h0)) blocks"

log "== I. a wrong setting stops it at once"
out=$(env PRODUCER_RPC_PASSWORD=test-only EMPTY_BLOCKS_PAY=everyone sh "$DIR/producer.sh" 2>&1); rc=$?
check "$rc" "2" "EMPTY_BLOCKS_PAY=everyone is refused"

log "== J. one forced write per block"
stop_node; start_node -debug=coindb || exit 99
w0=$(grep -c 'FORCE_SYNC' "$D/regtest/debug.log"); h0=$(height)
start_producer INTERVAL=1
sleep 8
stop_producer
h1=$(height); w1=$(grep -c 'FORCE_SYNC' "$D/regtest/debug.log")
[ "$h1" -gt "$h0" ] && [ $((w1 - w0)) -ge $((h1 - h0)) ] && ok "the node wrote its state at least once per block ($((w1 - w0)) writes, $((h1 - h0)) blocks)" || bad "$((w1 - w0)) forced writes for $((h1 - h0)) blocks"
check "$(grep -c -E 'mining failed|saving failed' "$DIR/producer.log")" "$F1" "after the unclean stops the producer logged no failed block and no failed save"
stop_node
log "== done: $PASS passed, $FAIL failed"
exit "$FAIL"
