#!/bin/sh
# The practice network's block producer: one block every INTERVAL seconds, so
# a reader's payment confirms in under a minute.
#
# Who is paid. A practice block's reward has been zero since block 4,950
# (regtest halves 50 coins every 150 blocks), so from there on a block with no
# payments in it has nothing to pay anyone. Such a block pays nobody: its coinbase output is an empty OP_RETURN, which no
# wallet, no index and no list of unspent coins has to carry. It is made from
# an empty list of payments, so a payment that arrives at that very moment
# waits for the next block and keeps its fee. A block made while payments wait
# is paid to the treasury wallet, which gets their fees, at a new address
# every ROTATE such blocks (Esplora reads down an address's whole history to
# answer some questions about it, so no address is paid for ever). So is every
# block below REWARD_ENDS, on a young chain, where the reward is real.
#
# Until this change every block was paid to the treasury: one worthless coin
# per block, 2,880 a day, in a wallet that in the end held 113,000 of them.
# EMPTY_BLOCKS_PAY=treasury brings that back.
#
# Saving. A node writes down which blocks it has about once an hour. Killed in
# between (out of memory, a power cut) it comes back without the blocks made
# since, and on a network of one node nobody can hand them back. So after
# every SAVE_EVERY blocks the node is asked a question it can only answer
# after writing its state to disk (gettxoutsetinfo). SAVE_EVERY=0 turns that
# off.
set -eu
INTERVAL=${INTERVAL:-30}
ROTATE=${ROTATE:-100}
SAVE_EVERY=${SAVE_EVERY:-1}
EMPTY_BLOCKS_PAY=${EMPTY_BLOCKS_PAY:-nobody}
REWARD_ENDS=${REWARD_ENDS:-4950}

cli() {
  bitcoin-cli -regtest -rpcconnect=bitcoind -rpcport=18443 \
    -rpcuser=producer -rpcpassword="$PRODUCER_RPC_PASSWORD" "$@"
}
stamp() { date -u +%Y-%m-%dT%H:%M:%SZ; }
# The block's hash out of either answer: a list of one hash, or {"hash": ...}.
hash_in() { printf '%s' "$1" | tr -d ' []{}"\n' | sed 's/^hash://'; }

case "$EMPTY_BLOCKS_PAY" in nobody|treasury) ;; *) echo "EMPTY_BLOCKS_PAY must be nobody or treasury" >&2; exit 2 ;; esac

cli -rpcwait getblockcount >/dev/null
cli loadwallet treasury >/dev/null 2>&1 || true
echo "producer: a block every ${INTERVAL}s; a block with no payments pays ${EMPTY_BLOCKS_PAY}; fees go to a new treasury address every ${ROTATE} paid blocks; the node saves its state every ${SAVE_EVERY} blocks"

made=0        # blocks made since this script started
paid=0        # of them, blocks paid to the treasury
saved=0       # the count of made blocks at the last save
address=""
rotate_at=0
while true; do
  # How many payments wait? No answer means the node is down or still starting.
  if ! info=$(cli getmempoolinfo 2>&1); then
    echo "$(stamp) mining failed: $info" >&2
    sleep "$INTERVAL"
    continue
  fi
  waiting=$(printf '%s' "$info" | sed -n 's/.*"size": *\([0-9][0-9]*\).*/\1/p' | head -n 1)
  height=$(cli getblockcount 2>/dev/null || echo unknown)

  # Nobody is paid only when it is certain that nothing is lost by it: no
  # payment waits and the chain is past the height where the reward ended.
  if [ "$EMPTY_BLOCKS_PAY" = nobody ] && [ "$waiting" = 0 ] && [ "$height" -ge "$REWARD_ENDS" ] 2>/dev/null; then
    if out=$(cli generateblock "raw(6a)" '[]' 2>&1); then
      made=$((made + 1))
      echo "$(stamp) $(hash_in "$out")"
    else
      echo "$(stamp) mining failed: $out" >&2
    fi
  else
    if [ -z "$address" ] || [ "$paid" -ge "$rotate_at" ]; then
      address=$(cli -rpcwallet=treasury getnewaddress producer bech32)
      rotate_at=$((paid + ROTATE))
      echo "$(stamp) fees go to $address"
    fi
    if out=$(cli generatetoaddress 1 "$address" 2>&1); then
      made=$((made + 1))
      paid=$((paid + 1))
      echo "$(stamp) $(hash_in "$out")"
    else
      echo "$(stamp) mining failed: $out" >&2
    fi
  fi

  if [ "$SAVE_EVERY" -gt 0 ] && [ $((made - saved)) -ge "$SAVE_EVERY" ]; then
    if cli gettxoutsetinfo none >/dev/null 2>&1; then
      saved=$made
    else
      echo "$(stamp) saving failed: the node did not write its state down" >&2
    fi
  fi
  sleep "$INTERVAL"
done
