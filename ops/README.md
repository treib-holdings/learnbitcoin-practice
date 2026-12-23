# ops: the practice network

A private regtest chain on one small VPS: Bitcoin Core, electrs (Esplora REST
for the wallet, Electrum for Sparrow), a mempool explorer, the bots, and a
Cloudflare tunnel. Status: draft for spike S1, not deployed.

## What is reachable

| Name | Serves | Path |
|---|---|---|
| practice-electrum.learnbitcoin.com:50002 | Electrum over TLS (Sparrow, Electrum desktop) | DNS-only record to the droplet; electrum-tls (nginx stream) -> electrs:50001 |
| practice-explorer.learnbitcoin.com | mempool explorer, noindex | tunnel -> router:8082 -> mempool-web:8080 |
| practice-origin.learnbitcoin.com | Esplora REST and the bots API for the practice Worker only | tunnel -> router:8081, behind Cloudflare Access (service token) |
| ssh-practice.learnbitcoin.com | SSH for the operator | tunnel -> host:22, behind Cloudflare Access (service token) |

Published ports: 80 (ACME HTTP-01 only) and 50002. Docker-published ports
bypass the host firewall, so nothing else is published; the DigitalOcean cloud
firewall allows only these two. SSH has no public port: it runs only through
the tunnel, behind Cloudflare Access with a service token (Service Auth
policy). If Access ever fails, add an inbound rule for your current IP on
port 22 in the cloud firewall to get back in.

## First run (S1)

1. `ssh root@<ip> 'bash -s' < ops/bootstrap.sh`, then log in as `treib`.
2. Copy `ops/` to `/opt/learnbitcoin-practice/ops`; run `ops/make-secrets.sh`
   on the server. It writes `ops/.env` (mode 600): the MariaDB password and
   an `rpcauth` login each for mempool-api and the producer. electrs and
   `ops/cli.sh` use Core's cookie file, so there is no shared RPC password.
   (`--rotate` replaces the RPC logins.) The operator saves the tunnel token
   straight from the clipboard, without it passing through anything else:
   `pbpaste | ssh treib@<ip> /opt/learnbitcoin-practice/ops/save-tunnel-token.sh`
   (writes `ops/.env.tunnel`, prints only the tunnel ID).
3. `docker compose build bitcoind && docker compose up -d bitcoind`
4. Treasury: create the treasury wallet and mine the first ~5,000 blocks to it.
   Regtest halves the subsidy every 150 blocks, so this issues nearly all of
   the chain's ~15,000 practice BTC up front.
5. `docker compose up -d electrs mempool-db mempool-api mempool-web router cloudflared`
6. First certificate for practice-electrum.learnbitcoin.com (needs its DNS
   record and port 80 open): `sudo ops/certs/cert.sh issue`, then
   `docker compose up -d electrum-tls` (it cannot start without the
   certificate) and `sudo ops/certs/cert.sh install-timer` for renewals.
7. Bots: `sudo install -d -o 1000 -g 1000 /data/bots`, add `NTFY_TOPIC=` to
   `ops/.env` for alerts, then `docker compose build bots && docker compose up
   -d bots`. On first start they create the faucet wallet, refill it from the
   treasury and consolidate the treasury's small coins. See `bots/README.md`.

Interim kernel mitigation: `sudo bash ops/mitigations/cve-2026-98432.sh`
(applied 2026-11-13; removal steps in the script).

## Checks (spike S1, all run 2026-11-13)

- One block every 30 s (the producer); a 48-hour run is under way.
- Esplora REST and Electrum both serve a BIP84 wallet:
  `tools/integration/run-e2e.sh` and `tools/integration/electrum-check.ts`.
- The mempool frontend shows bcrt1 address and transaction pages.
- `generatetoaddress` honours `blockmaxweight`, and electrs and mempool follow
  an `invalidateblock` reorg: `tools/s1-checks/weight_and_reorg.py`.
- Pay it forward: `tools/integration/run-bots-e2e.sh`.
- A backup restores cleanly: `ops/backup/restore-drill.sh` (passed 2026-11-14).
- Still to do: Sparrow itself against the Electrum port.

## When blocks stop coming

The bots send "No new block for N min (is the producer running?)" when the
newest block is older than three minutes. The producer only asks the node to
make a block, so the question is nearly always why the node did not answer.
Look in this order, on the server:

```sh
free -m                                   # is memory gone, is swap full?
docker stats --no-stream                  # which container holds it
docker logs --since 2h producer 2>&1 | grep "mining failed" | tail
docker exec bitcoind bitcoin-cli -conf=/data/bitcoin/bitcoin.conf -datadir=/data/bitcoin getrpcinfo
```

`getrpcinfo` names the calls the node is busy with and for how long. A call
that runs for seconds, again and again, is the one to look at.

What happened on December 21 and 22, 2026: the treasury wallet was paid the
reward of every block, 2,880 a day, and by then held a coin for each of
112,000 blocks, nearly all of them worth nothing. The bots asked the node for
the whole list every minute (`listunspent`). Each answer took the node six
seconds and a few hundred megabytes, and glibc kept that much for each of the
node's sixteen memory pools: 4.4 GB on a server with 3.9. The server swapped,
the node stopped answering, and no block was made for up to 93 minutes at a
time. Since then the bots ask only for the coins they want and only once an
hour, and the node runs with one memory pool (`MALLOC_ARENA_MAX=1` in
`compose.yaml`). The hourly look takes a healthy node a fraction of a second.
The treasury no longer gains a coin with every block either: see the next
section.

## When the wallet stops at an old block

The bots send "electrs is N blocks behind the node" when the index has fallen
more than three blocks behind. The wallet, Sparrow and the explorer's address
pages read the index (electrs), so they show an old newest block while the
node goes on making new ones. Look in this order, on the server:

```sh
docker exec router wget -q -O- http://electrs:3000/blocks/tip/height   # the index
ops/cli.sh getblockcount                                               # the node
docker logs --since 1h electrs 2>&1 | grep " index: "                  # what run-electrs.sh did
```

What happened on December 23, 2026: electrs looks the node's address up once,
when it starts. Docker gives a starting container the lowest free address on
the network. The nightly backup stops the producer, the bots and the node, so
three addresses are free when the node starts again. Until then the node had
held the lowest of the three, and got it back every night. A reboot the day
before had dealt the addresses anew, the node came back from the backup at the
address the producer had held, and electrs went on knocking on the node's old
one. It reports that as a warning and prints errors only, so its log stayed
empty. The index stood still for 18 minutes, until electrs was restarted by
hand.

Since then electrs is started by `ops/electrs/run-electrs.sh`. The script
looks the node's name up, hands electrs the address, and looks again every
five seconds. When the name leads to another address, nothing answers any
more at the old one and the node answers at the new one, it stops electrs and
starts it again there, in the same container, and writes a line
(`index: the node moved from ... to ...`). electrs writes an error line of
its own when it is stopped that way, and the bots may send "electrs is not
answering" and "recovered" a minute apart: on such a night both are the cure
at work. `tools/index-check/` reproduces the failure on a throwaway network
and checks the cure.

The script cures this one cause. Should the index stand still for another
reason, `docker compose restart electrs` is safe at any time: it is back
within seconds and catches up by itself. The index's health in `docker ps`
says whether electrs answers; "Up" alone says only that the script runs.

Two things to know when changing it. The container keeps the copy of the
script it was started with: after a change, `docker compose restart electrs`.
And the script has to be on the server before a `compose.yaml` that names it,
or Docker makes a folder in its place.

The explorer has the same weakness in one place of its own: its web container
looks `mempool-api` up once, at its start. If the explorer's pages load but
show no data after a restart, `docker compose restart mempool-web`.

## The block producer

`ops/producer/producer.sh` makes one block every 30 seconds. Two things about
it are not obvious.

**Who a block pays.** A practice block's reward has been zero since block
4,950 (regtest halves 50 coins every 150 blocks). From there on a block with
no payments in it pays nobody: its coinbase output is an empty
`OP_RETURN`, made with `generateblock "raw(6a)" '[]'`. Nothing has to carry
such an output, not the treasury wallet, not the chain's set of unspent coins,
not the index. The empty list matters: the block takes no payment in, so a
payment that arrives at that very moment waits for the next block and keeps
its fee (`generatetodescriptor` would take it into the block and burn the
fee). A block made while payments wait is made with `generatetoaddress` and
paid to the treasury wallet, which gets the fees, at a new address every 100
such blocks. So is every block of a young chain, below block 4,950, where the
reward is real (`REWARD_ENDS`).

Until this change every block was paid to the treasury: 2,880 worthless coins
a day, 113,000 of them in the end, in the wallet, in the set of unspent coins
and in the index. `EMPTY_BLOCKS_PAY=treasury` brings that back.

**Saving.** A node writes down which blocks it has about once an hour (50 to
70 minutes; no setting changes that). Killed in between, by the kernel for
want of memory or by a power cut, it starts again from that last save, and on
a network of one node nobody can hand the newer blocks back. The chain lost
27, 2 and 51 blocks that way in December 2026. So after every block the
producer asks the node `gettxoutsetinfo none`, which the node can only answer
after writing its state to disk (`scantxoutset` and `dumptxoutset` do the
same; `savemempool`, `verifychain` and `getblockchaininfo` do not).
`SAVE_EVERY` is the number of blocks between two saves; 0 turns saving off. A
save that fails is logged ("saving failed"), because each save also puts off
the node's own hourly one.

`EMPTY_BLOCKS_PAY` and `SAVE_EVERY` are read from `ops/.env` (see the
producer's `environment:` in `compose.yaml`); after a change there,
`docker compose up -d producer`.

If blocks are lost all the same, they can be found again only before the next
block is made: the node writes that block over the place in its block file
where the first lost one lies. So stop the producer before the node is
started again, start the node once with `-reindex`, wait until it is back at
its old height, and ask it `gettxoutsetinfo none` before the producer starts
(a reindex does not save what it found). A reindex hands every block to the
treasury wallet again and is slow: on a test box 5,000 blocks took eleven
minutes. On the practice chain count on hours, with the index, the explorer
and the bots stopped as well; for a block or two it is not worth it.

Both were tried against a throwaway node before they went live.
`tools/producer-check/` runs the producer on a chain of 5,200 blocks, just
past the end of the reward, and checks who each block pays and what an
unclean stop costs. The node's memory at the practice chain's length and
beyond was measured separately.

## Backups

Nightly at 03:30 UTC (`ops/backup/backup.sh`, installed by
`sudo ops/backup/install-timer.sh`) to the R2 bucket
`learnbitcoin-practice-backups`, which has its own token, scoped to that
bucket only, and a lifecycle rule that deletes objects after 30 days.

- `chain/`: the regtest datadir, Core wallets included, copied at rest. The
  producer and bots pause for about half a minute, and the node for about 10
  seconds.
- `bots/`: the faucet's payout records (SQLite backup API).
- `manifests/`: height, tip and wallet balances at backup time.
- Not backed up: secrets (regenerate with `make-secrets.sh`, and fetch the
  tunnel token again from the dashboard), the electrs index and explorer
  database (they rebuild), and the certificate (re-issue).

Credentials: `ssh -t <server> ops/backup/save-r2-creds.sh <account-id>`
writes `ops/.rclone.conf` (mode 600) with hidden input. A failed backup
alerts the ntfy topic. To test a restore: `ops/backup/restore-drill.sh`.

## Starting the chain again

`ops/reset-chain.sh` starts the chain from its first block: the same network,
host names, settings, secrets and certificate, and no history. Without
`--yes` it only says what it would do. With it, it stops everything that
reads or writes the chain, moves the old chain, its index, the explorer's
database and the faucet's records to `/data/before-reset-<time>/` (nothing is
deleted), mines 5,000 blocks to a new treasury wallet with a new reward
address every 100 blocks, builds the index and the explorer again, starts the
producer and the bots, and checks the result. It prints how to go back to the
old chain, whether it finished or stopped half-way.

Every practice wallet shows no coins afterwards, so the time for it is after
the last test and before the first reader. Run it in a session that outlives
the connection:

```sh
cd /opt/learnbitcoin-practice/ops
nohup setsid ./reset-chain.sh --yes > ../reset.log 2>&1 < /dev/null &
tail -f ../reset.log
```

It took four and a half minutes on 2026-11-14 (most of it the mining); the
explorer and the Electrum port were away for that long. A desktop wallet that
had synced the old chain needs its cached data for this network cleared.

## Cross-check without the VPS

`tools/regtest-crosscheck/run.sh` runs the wallet library against Bitcoin
Core in a throwaway, network-less container on a box that already has a
verified Core image. It passed on 2026-11-13 with Core 31.2.
