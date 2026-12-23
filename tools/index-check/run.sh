#!/usr/bin/env bash
# Check that the index (electrs) finds the node again after the node's address
# on the Docker network has changed, and show what happens without
# ops/electrs/run-electrs.sh: the index stands still while the node makes
# blocks, which is what stopped the practice wallet on December 23, 2026.
#
# On a box that already has a verified Core image and the electrs image, it
# makes a throwaway network that leads nowhere outside, a node, an index and
# a few containers that only hold addresses, under names of their own
# (lbp-ix-...), runs check.sh there, and removes all of it afterwards. No
# practice network is touched, and neither are the box's own containers. It
# refuses to run on a box that runs the practice network itself. electrs is
# started with the arguments ops/compose.yaml gives it.
#
#   XCHECK_HOST         ssh alias of the box (required)
#   XCHECK_IMAGE        a verified Bitcoin Core image on that box (required)
#   XCHECK_INDEX_IMAGE  the electrs image on that box (default: the one
#                       ops/compose.yaml names; it is never pulled)
#   XCHECK_OUT          optional path to keep a copy of the checks' lines
#
#   XCHECK_HOST=mybox XCHECK_IMAGE=me/bitcoind:31.2 tools/index-check/run.sh
set -euo pipefail

HOST=${XCHECK_HOST:?set XCHECK_HOST to the ssh alias of a box with Docker}
IMAGE=${XCHECK_IMAGE:?set XCHECK_IMAGE to a verified Bitcoin Core image on that box}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
COMPOSE=$ROOT/ops/compose.yaml
EXPECT=36   # the number of checks check.sh makes: a run that makes fewer has not checked everything
INDEX_IMAGE=${XCHECK_INDEX_IMAGE:-$(sed -n 's/^ *image: *\(mempool\/electrs@sha256:[0-9a-f]*\).*/\1/p' "$COMPOSE" | head -n 1)}
[ -n "$INDEX_IMAGE" ] || { echo "ops/compose.yaml names no electrs image: set XCHECK_INDEX_IMAGE"; exit 1; }
# What compose hands electrs: the list under "command:" of the electrs service, without its comments.
ARGS=$(awk '/^  electrs:/{s=1} s&&/^    command:/{c=1; next} c&&/^      - /{sub(/^      - /,""); sub(/ +#.*$/,""); printf "%s ", $0; next} c&&/^      #/{next} c{exit}' "$COMPOSE")
[ -n "$ARGS" ] || { echo "could not read the electrs command from ops/compose.yaml"; exit 1; }
grep -q '^    entrypoint: \["/bin/sh", "/electrs/run-electrs.sh"\]$' "$COMPOSE" || { echo "ops/compose.yaml does not start electrs through /electrs/run-electrs.sh: this check would test something else"; exit 1; }
grep -q '^      NODE_RPC: bitcoind:18443$' "$COMPOSE" || { echo "ops/compose.yaml does not give the script NODE_RPC: this check would test something else"; exit 1; }
case "$ARGS" in *--daemon-rpc-addr*) echo "the electrs command in ops/compose.yaml still names the node's address"; exit 1 ;; esac
REMOTE=/tmp/lbp-index-check
WORK=$(mktemp -d)
SSHO="-o ControlMaster=auto -o ControlPath=/tmp/lbp-cm-%C -o ControlPersist=120 -o BatchMode=yes -o ConnectTimeout=25"
OURS="lbp-ix-index lbp-ix-node lbp-ix-a lbp-ix-b lbp-ix-twin lbp-ix-broken lbp-ix-once"

locked=0
cleanup() {
  if [ "$locked" = 1 ]; then
    ssh $SSHO "$HOST" "docker rm -f $OURS >/dev/null 2>&1; docker network rm lbp-ix-net >/dev/null 2>&1; rm -rf $REMOTE; rmdir $REMOTE.lock 2>/dev/null" || true
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

if ssh $SSHO "$HOST" "docker ps -a --format '{{.Label \"com.docker.compose.project\"}}' | grep -q -x learnbitcoin-practice"; then
  echo "that box runs the practice network itself: this check is for a test box, nothing was started"; exit 1
fi
ssh $SSHO "$HOST" "docker image inspect '$IMAGE' >/dev/null && docker image inspect '$INDEX_IMAGE' >/dev/null" ||
  { echo "the box does not have both images ($IMAGE, $INDEX_IMAGE): nothing was started"; exit 1; }
ssh $SSHO "$HOST" "mkdir $REMOTE.lock" || { echo "another run of this check holds $REMOTE.lock on the box: nothing was started"; exit 1; }
locked=1
ssh $SSHO "$HOST" "docker rm -f $OURS >/dev/null 2>&1; docker network rm lbp-ix-net >/dev/null 2>&1; rm -rf $REMOTE && mkdir -p $REMOTE/data $REMOTE/index"
scp $SSHO -q "$HERE/check.sh" "$ROOT/ops/electrs/run-electrs.sh" "$ROOT/ops/bitcoind/bitcoin.conf" "$HOST:$REMOTE/"

ssh $SSHO "$HOST" "bash $REMOTE/check.sh $REMOTE '$IMAGE' '$INDEX_IMAGE' '$ARGS'" | tee "$WORK/out.txt" || true

if [ -n "${XCHECK_OUT:-}" ]; then cp "$WORK/out.txt" "$XCHECK_OUT"; fi
if grep -q "^[0-9:]* == done: $EXPECT passed, 0 failed\$" "$WORK/out.txt"; then echo "ALL OK"; else echo "FAILED (wanted $EXPECT passed, 0 failed)"; exit 1; fi
