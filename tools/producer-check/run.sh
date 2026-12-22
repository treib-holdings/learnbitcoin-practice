#!/usr/bin/env bash
# Run the block producer (ops/producer/producer.sh) against a throwaway
# Bitcoin Core node and check what it does: who each block pays, what happens
# to a payment that arrives while an empty block is made, and how many blocks
# an unclean stop of the node costs with and without the producer's saves.
#
# Starts a throwaway Core container (no network at all, limited memory) on a
# box that already has a verified Core image, runs check.sh inside it, and
# removes the container and its directory afterwards. No practice network is
# touched, and neither is the box's own bitcoind.
#
#   XCHECK_HOST   ssh alias of the box (required)
#   XCHECK_IMAGE  a verified Bitcoin Core image on that box (required)
#   XCHECK_OUT    optional path to keep a copy of the checks' lines
#
#   XCHECK_HOST=mybox XCHECK_IMAGE=me/bitcoind:31.2 tools/producer-check/run.sh
set -euo pipefail

HOST=${XCHECK_HOST:?set XCHECK_HOST to the ssh alias of a box with Docker}
IMAGE=${XCHECK_IMAGE:?set XCHECK_IMAGE to a verified Bitcoin Core image on that box}
NAME=lbp-producer-check
REMOTE=/tmp/$NAME
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
WORK=$(mktemp -d)
# One multiplexed connection for every ssh/scp below (see regtest-crosscheck).
SSHO="-o ControlMaster=auto -o ControlPath=/tmp/lbp-cm-%C -o ControlPersist=120 -o BatchMode=yes -o ConnectTimeout=25"

cleanup() {
  ssh $SSHO "$HOST" "docker rm -f $NAME >/dev/null 2>&1 || true; rm -rf $REMOTE" || true
  rm -rf "$WORK"
}
trap cleanup EXIT

# The practice node's settings that matter here (ops/bitcoind/bitcoin.conf),
# and a login for the producer made the way Core's rpcauth tool makes one.
# The password is only ever used inside the throwaway container.
cat > "$WORK/bitcoin.conf" <<'EOF'
regtest=1
[regtest]
server=1
txindex=1
listen=0
dnsseed=0
fixedseeds=0
acceptnonstdtxn=0
fallbackfee=0.00002
blockmaxweight=400000
maxmempool=100
dbcache=100
EOF
python3 - >> "$WORK/bitcoin.conf" <<'EOF'
import hashlib, hmac, os
salt = os.urandom(16).hex()
print('rpcauth=producer:' + salt + '$' + hmac.new(salt.encode(), b'test-only', hashlib.sha256).hexdigest())
EOF

ssh $SSHO "$HOST" "docker rm -f $NAME >/dev/null 2>&1 || true; rm -rf $REMOTE && mkdir -p $REMOTE/data"
scp $SSHO -q "$HERE/check.sh" "$ROOT/ops/producer/producer.sh" "$HOST:$REMOTE/"
scp $SSHO -q "$WORK/bitcoin.conf" "$HOST:$REMOTE/data/"

# The producer reaches the node by the name "bitcoind", as it does in compose.
# MALLOC_ARENA_MAX as in ops/compose.yaml.
status=0
ssh $SSHO "$HOST" bash -s <<EOF | tee "$WORK/out.txt" || status=$?
set -e
docker run -d --init --name $NAME --network none --add-host bitcoind:127.0.0.1 \
  --memory 2g -e MALLOC_ARENA_MAX=1 --user "\$(id -u):\$(id -g)" \
  -v $REMOTE:$REMOTE --entrypoint sleep $IMAGE infinity >/dev/null
docker exec $NAME bash $REMOTE/check.sh $REMOTE
EOF

if [ -n "${XCHECK_OUT:-}" ]; then cp "$WORK/out.txt" "$XCHECK_OUT"; fi
if grep -q '^[0-9:]* == done: [0-9]* passed, 0 failed$' "$WORK/out.txt"; then echo "ALL OK"; else echo "FAILED"; exit 1; fi
