# Security review 2: changes since review 1

Commit range `39d5add..98f19a3` (`git diff 39d5add 98f19a3`), 2026-11-28. The reviewer did not write this code. The references are `docs/SPEC.md` (Hesap yapıları, Talimatlar, Değişmezler, Saldırı → test matrisi), `docs/IMPLEMENTATION_PLAN.md` (§1.5, §6a, §6b, §7), `docs/deploy.md` and review 1. The code was read at `98f19a3`. Every path that the findings and PoCs depend on (`app/app/api`, `app/lib/audit`, `app/lib/notices`, `packages/client/src`, `programs/`, matrix inputs) is identical in the current working tree, which also holds another session's later commits (out of scope). This report is the only file the review created or changed.

Threat model: the public devnet demo at https://unknot-umut-28c4.vercel.app. Attackers are anonymous visitors. Severity reflects the server keys' SOL and tokens, the correctness of what the demo and the Audit page show, and whether one visitor can break the demo for others.

## Summary

- **Program (`programs/unknot/`): no change to `src/` in the range, and no finding.** New tests: `test_sort_order_is_raw_bytes` and `test_token2022_no_ext_ok`; the fixture now takes the token program. All three review 1 findings stay fixed.
- **App and server: one high, four medium and two low findings.** H-1, M-1, M-2 and M-3 were reproduced: on a local `solana-test-validator` with the real route handlers running in process, or offline against the real relay pipeline.
- **Attack matrix: all 18 rows have a directed test, and all pass.** `node scripts/attack-matrix.ts --build --check` exits 0 at `98f19a3`.
- **The live deployment was not examined.** The session's permission system refused a read-only GET to it, so all evidence below is local. On-chain facts such as the program's upgrade authority, the IDL metadata authority and the relayer balance were not checked.

| ID | Severity | Where | Title |
| --- | --- | --- | --- |
| H-1 | High | `app/app/api/sandbox/fund/route.ts:87-121` | The faucet's "once per round" check reads token accounts the visitor controls. Each repeat makes the relayer pay ATA rent that the visitor reclaims, and the faucet ignores the 0.5 SOL floor |
| M-1 | Medium | `app/app/api/_lib/relay.ts:80-92`, `relay-policy.ts:464-481` | The per-cluster relay limit counts transactions before simulation, so a non-member can block any cluster's relays |
| M-2 | Medium | `app/lib/audit/checks.ts:406-414`, `:337-339`; `app/lib/audit/read.ts:60-67` | Anyone can turn a correct round's audit red: by sending tokens to the vault, or by claiming with truncated logs |
| M-3 | Medium | `app/lib/audit/read.ts:50-73`, `app/app/api/rpc/route.ts:14` | Anyone can make a cluster's audit unreadable (grey) by padding its transaction history |
| M-4 | Medium | `app/app/api/relay/route.ts:22`, `relay-policy.ts:65`, `docs/deploy.md:77-84` | The per-transaction cap does not bound the drain rate: one IP takes the relayer to the floor in about ten minutes |
| L-1 | Low | `packages/client/src/settlement-events.ts:10-21`, `app/lib/sandbox/round.ts:197-207` | Settlement notices can be built from a forged RoundSettled event when the browser does not know the settle signature |
| L-2 | Low | `app/lib/sandbox/attacks.ts:200-244` | The "ineligible" fraud-desk attack leaves a real EUR 5,000 debt in the cluster when its veto misses the 15 s window |

## Findings

### H-1 (High): the faucet can be repeated at will and pays rent that the visitor takes back

**Where:**
- `app/app/api/sandbox/fund/route.ts:87-97`: "Once per round" means "no ops-key token account of the cluster holds tokens". A missing account counts as not funded (`:95`).
- `:100-121`: for every member with a budget, the relayer pays for `CreateAssociatedTokenIdempotent` (2,039,280 lamports of rent if the account is missing) plus the fee, and the faucet mints.
- `:76-83`: every Active member of the cluster is funded. There is no cap on the number of members.
- Nothing in this route reads the relayer balance. The 0.5 SOL floor (`RELAYER_MIN_BALANCE`) is enforced only in `app/app/api/_lib/relay.ts:96-103`. The other server routes that spend relayer SOL don't check it either: `sandbox/cluster`, `operator/open-round`, `solver/settle` and `attack`.

**Cause.** The ops keys are browser keys, and the visitor who created the cluster holds their seeds. The visitor can therefore empty and close every ops token account. The faucet then sees an unfunded round and, through the relayer, creates and pays for the accounts again. The ATA rent goes to whatever destination the closing owner names.

**Attack (inputs → wrong result):**
1. `POST /api/sandbox/cluster` returns a cluster and its token. Add 5 members and the 10 demo invoices through the relay, as the UI does.
2. `POST /api/sandbox/fund {cluster}` with the token. The relayer pays 5 × (2,039,280 rent + 10,000 fee).
3. One transaction signed by the 5 ops keys: `Burn` the tEURC and `CloseAccount`, with destination = the attacker's wallet.
4. Repeat from step 2. No round needs to be opened, and `activeRound` stays 0.

**Measured** (local validator, real `/api/sandbox/cluster`, `/api/operator/add-member`, `/api/relay` and `/api/sandbox/fund`; `fund-drain.mjs`):

| Step | Result |
| --- | --- |
| fund, cycle 0, 1, 2 | 200 each time; 5 accounts, 19,900 tEURC; relayer −10,246,400 lamports each time |
| fund again before closing | 409 `AlreadyFunded` (the check works only while the visitor leaves the tokens in place) |
| burn + close (1 transaction, attacker pays the fee) | attacker +10,166,400 lamports per cycle |
| after 3 cycles | relayer −30,739,200, attacker +30,499,200 |
| relayer lowered to 0.3 SOL: `/api/relay` | 503 `RELAYER_LOW_BALANCE` |
| relayer at 0.3 SOL: `/api/sandbox/fund` | 200, relayer −10,246,400 |

An earlier variant (`review2-poc.mjs`, part A) rotated the ops keys with relayed `set_ops_key` and reached the same result. Rotation is not needed.

**Impact:**
- Server SOL moves to the visitor. At the route's limit (6 calls/min per IP, in memory per instance) and with 5 members, that is about 0.06 SOL/min per IP.
- Because the member count is not capped, a cluster with N indebted members drains N × 2.05 million lamports per call. The member and invoice rent spent to set that cluster up is paid back after a few calls. This was not measured beyond 5 members.
- The drain continues below the 0.5 SOL floor, until the relayer cannot pay any fee. Then every visitor's cluster creation, open-round, settle, relay and claim fails.
- `docs/deploy.md:72,81` states that the only exposure is worthless tEURC. That is wrong.

**Fix:**
- Check `RELAYER_MIN_BALANCE` in every server route that spends relayer SOL (`fund`, `cluster`, `open-round`, `settle`, `attack`).
- Make "once per round" depend on state the visitor cannot undo. Two options:
  - a shared store keyed by (cluster, `roundCounter + 1`);
  - chain history: the signature history of an ATA address survives `CloseAccount`, so an earlier faucet mint to it stays visible.
- Cap the funded members per cluster at the sandbox size (5), and fund only the rounds the demo budgets.

**Missing tests:**
- `app/test/fund.test.ts`, or a route test with a fake RPC: "fund refuses a round whose ops accounts were funded and then closed".
- "fund refuses when the relayer is below RELAYER_MIN_BALANCE".
- "fund funds at most 5 members".

### M-1 (Medium): failed transactions use up a victim cluster's relay limit

**Where:** `app/app/api/_lib/relay.ts:80-92` increments the per-cluster counter, keyed by `relayScopes` (`relay-policy.ts:464-481`), after the static checks and before the balance read and the simulation. The static checks (`relay-policy.ts:255-344`) do not ask whether the signers belong to the named cluster.

**Attack (inputs → wrong result):**
1. The victim's cluster address is public: on chain, and through `getProgramAccounts` via `/api/rpc`.
2. The attacker signs, with its own keys, transactions whose `create_invoice` instructions name the victim's cluster. One transaction can name several clusters.
3. Each transaction passes the static checks, consumes one unit of `relay-scope:cluster:<victim>`, then fails simulation and is never sent.
4. After 60 such transactions in a minute (the default, per instance), every legitimate relay for that cluster gets 429 `RATE_LIMITED` for the rest of the window. The per-IP limit is 40/min, so two IPs keep a cluster blocked indefinitely.

**Measured** (offline, real `relayTransaction`, `relay-policy` and `rate-limit`; fake RPC; `cluster-limit-dos.mjs`):
- 60 transactions from a non-member, each naming two victim clusters: 60 × `SIMULATION_FAILED`, 60 simulated, 0 sent.
- A legitimate relay for each of the two victims: `RATE_LIMITED` (429), "try again in 60 s".

**Impact.** One visitor can freeze a jury member's (or the demo's) cluster: no deposits, claims, invoices or vetoes. This is the "block a shared cluster" case in the threat model, created by the per-cluster limit added after review 1. No funds are lost.

**Fix.** Count against the cluster only the transactions that pass simulation (or that are sent). Charge failed attempts to the per-IP limit only, and keep the attack-mode path as it is (its failures are intended).

**Missing test** (`app/test/relay-cluster-limit.test.ts`): "per cluster: transactions that fail simulation do not use up the cluster's limit".

### M-2 (Medium): two third-party ways to make a correct round's audit fail

**Where:**
- Vault row: `app/lib/audit/checks.ts:406-414` requires `vault amount == Σ BudgetDeposited − Σ Claimed` exactly.
- Claims row: `:337-339` fails a claimed MemberRound that has no Claimed event.
- History read: `app/lib/audit/read.ts:60-67` reads events from the logs and does not notice the runtime's `Log truncated` marker.

**Attack A: dust in the vault.**
- The round's vault is an ordinary ATA, and anyone can transfer tokens into it.
- Claims are permissionless, so the attacker can first claim for every member, which arms the row.
- Then the attacker sends 0.000001 tEURC to the vault. The tEURC comes from the attacker's own cluster's faucet.
- The vault row turns `fail` ("The vault did not pay out exactly what it took in"), the AUDITED seal disappears, and this is permanent: the vault has no owner who can send the dust back except the round PDA.
- Invariant 2 of the SPEC (vault sufficiency) holds throughout; the round is correct.

**Attack B: a claim whose logs are truncated.**
- `claim` takes only the payer as a signer (SPEC: "Herkes").
- The attacker sends `[45 × empty SPL Memo, claim(member D)]`. The memos fill the 10,000-byte log buffer.
- The claim succeeds and `claimed = true`, but its `Program data:` line (`emit!`) is dropped.
- The claims row turns `fail` ("marked claimed, 0 Claimed events found"). For a claim with amount > 0, the vault row would fail too, because the outflow is missing from the events.
- A watcher bot can do this to every settled round, because whoever claims first decides.

**Measured** (local validator, `review2-poc.mjs`, part B):

| Step | Audit result |
| --- | --- |
| round 1 after all claims | 9 × pass, `allPassed = true` |
| + 1 base unit sent to the vault | vault = **fail**, `allPassed = false` |
| round 2, claim for D sent after 45 memos | transaction err = null, 168 log lines, `Log truncated` present, 0 `Program data:` lines; MemberRound `claimed = true`; claims = **fail** |

**Impact.** The Audit page shows FAILED (red) for rounds that are sound. That is the one result the page must never give without cause (DESIGN 7.11; plan §6c: missing data is "unknown", never a verdict).

**Fix:**
- Vault: pass when `vault ≥ in − out`, and show any surplus as context ("received outside deposit_budget").
- Truncated logs: treat a transaction whose logs contain `Log truncated` as unreadable, so the dependent rows become unknown, not failed.
- Better: take claim and deposit amounts from `meta.preTokenBalances` / `postTokenBalances` of the vault, which logs do not limit.
- Longer term: `emit_cpi!` (plan §1.6), so events are carried in inner-instruction data instead of logs.

**Missing tests** (`app/test/audit.test.ts`):
- "tokens sent straight to the vault leave the vault row green and are shown as a surplus".
- "a claim transaction with truncated logs makes the claims row unknown, not failed".

### M-3 (Medium): padding a cluster's history makes its audit unreadable

**Where:**
- `app/lib/audit/read.ts:50-73` reads every successful signature of the cluster account (up to 20 × 1,000; more is an error, `:57`). It then makes one `getTransaction` per signature, from the visitor's browser through `/api/rpc`.
- `/api/rpc` allows 600 requests per minute per IP (`app/app/api/rpc/route.ts:14`).

**Attack.**
- Any successful transaction that lists the cluster account, even read-only (for example a System transfer with an extra account), joins `getSignaturesForAddress(cluster)`. Each one costs the attacker 5,000 lamports.
- About 600 such transactions (about 0.003 devnet SOL) push one audit over a visitor's per-IP budget. `getTransaction` then gets 429, the history is null, and every history-based row turns grey.
- 20,000 transactions (0.1 SOL) make every audit of that cluster fail permanently ("the cluster has more transactions than the audit reads"), whatever the rate limits.
- The same padding on the round address pushes the settle transaction out of the 25 signatures that `fetchSettlement` scans (`app/lib/sandbox/round.ts:201`). When the browser does not have the settle signature, the rope animation and the settlement notices then disappear.

**Measured** (local validator, `review2-poc.mjs`, part C; proxy limit lowered to 150/min to keep the run short):
- Clean audit of round 1 through the real `/api/rpc` handler: 48 RPC calls, all rows readable.
- After 160 junk transfers: 155 calls, then "HTTP error (429): Too Many Requests" for both the history and the vault balance. Eight of the nine rows were unknown; `net-sum` passed.

**Impact.** One visitor can take away the "anyone can audit a round" claim for the demo cluster, cheaply and for good. The rows turn grey rather than green, so nothing false is shown.

A related point: `/api/rpc` forwards to the one `SOLANA_RPC_URL` that also serves the server routes. Its per-IP limit (600/min, in memory per instance) is as large as the whole quota of common hosted devnet tiers (10 req/s), so one visitor at the limit can slow every other visitor and every server route.

**Fix:**
- Read the history server-side, once per cluster, with a cache and incremental `until` paging, and outside the per-browser limit.
- Report "history too large or padded" as such, not "Devnet is slow".
- Add a global upstream budget to `/api/rpc` on top of the per-IP one.

**Missing test** (`app/test/audit.test.ts`): "a history with many unrelated transactions is read within a bounded number of requests, or reported as padded".

### M-4 (Medium): the drain rate is bounded per transaction, not per visitor

**Where:**
- `/api/relay` allows 40 transactions per minute per IP (`app/app/api/relay/route.ts:22`), each with up to 0.01 SOL of relayer spend (`relay-policy.ts:65`).
- The rent it pays for Invoice, Member and MemberRound PDAs is locked for good: the SPEC never closes them.
- The per-cluster limit (60/min) is above the per-IP limit, so it does not bind.
- `docs/deploy.md:77-84` says "Para kaybı olmaz" and treats faster draining as a multi-instance effect.

**Attack.** From a single IP, in a single cluster of the visitor's own: relay transactions holding 4 × `create_invoice` each (4 × 2,296,800 rent + fee), 40 per minute.

**Measured** (`review2-poc.mjs`, A1): one such relayed transaction returns 200 and costs the relayer 9,197,200 lamports. At 40/min that is about 0.368 SOL/min. A relayer funded with 4 SOL reaches the 0.5 SOL floor in about 9.5 minutes, and from then on the sandbox is read-only for everyone until it is refilled. Several IPs or instances shorten this proportionally.

The root cause predates this range. The range added the documentation claim and a per-cluster limit that does not address it.

**Fix.** Give each cluster a rent budget derived from chain, which holds across instances. A whole sandbox run costs about 0.075 SOL (plan §1.2), so:
- the add-member route refuses more than 5 members per cluster;
- the relay refuses `create_invoice` once the cluster holds about 20 invoices, counted with one `getProgramAccounts`;
- cluster creation is capped per IP per hour.

**Missing test** (`app/test/relay.test.ts`): "the relay refuses create_invoice for a cluster that already holds the sandbox maximum of invoices".

### L-1 (Low): settlement notices trust any RoundSettled-shaped log line

**Where:**
- `packages/client/src/settlement-events.ts:10-21` returns the first `Program data:` line that decodes as RoundSettled. It does not follow the invoke stack, as `parseUnknotEvents` does (`packages/client/src/events.ts:60-89`).
- `app/lib/sandbox/round.ts:197-207`: when the browser has no settle signature in its notes, it scans the round's 25 newest successful signatures, newest first.

**Attack.**
1. An attacker deploys a small devnet program that calls `sol_log_data(instruction data)`.
2. After the settlement, the attacker sends a transaction that mentions the round and logs the RoundSettled discriminator, the round address and invented legs (x and previous outstanding amounts on real invoices).
3. A browser that lacks the signature (for example after a timed-out settle request) takes the fake event.
4. It builds the rope graph, the PDF notices and the Peppol Invoice Responses (`app/lib/notices/model.ts:75-88`; `ResponseCode` PD, `invoiceResponse.ts:84`) from it, with the attacker's transaction as "Settlement transaction".

The big figure (`Round.total_x`) and the Audit page, which checks the invoke stack, stay correct.

**Fix.** Use `parseUnknotEvents` in `fetchSettlement`, and require the transaction to invoke unknot `settle_round`.

**Missing test** (`packages/client/test/settlement-events.test.ts`): "a RoundSettled-shaped Program data line written by another program is ignored".

### L-2 (Low): a missed veto turns the fake invoice into real debt

**Where:** `app/lib/sandbox/attacks.ts:200-244` does three things in order:
1. Creates and accepts a EUR 5,000 invoice from S2 to M, due 30 days ago (`:205`).
2. Calls `/api/attack`. With "Record" on, the route waits up to 30 s for confirmation (`app/app/api/attack/route.ts:45-59`).
3. Only then has M's admin veto the invoice, best effort.

**Wrong result.** If more than 15 s pass between the accept and the veto (cold function start, devnet congestion, slow confirmation), the veto fails with DeadlinePassed. The invoice stays Accepted and enters the next round as real debt. Round 2 then settles a fabricated EUR 5,000 that differs from `demo_expected.json`, and the only sign is a muted note on the screen.

**Fix.** Give the fake invoice a due date far in the future. `NotYetEligible` is checked before `NotDue` (plan §1.4 step 4), so the attack still shows NotYetEligible, but the invoice can never enter a round during the demo.

**Missing test:** "the fraud-desk fake invoice cannot enter a later round when its veto fails".

## Other changes reviewed (no finding)

| Area | Result | Evidence |
| --- | --- | --- |
| `/api/attack` | Holds | It needs the cluster token, the cluster's operator must be the sandbox operator and the round's solver the sandbox solver (`attack.ts:181-184`). It builds exactly two settle transactions, both on chain data, and signs nothing else. A transaction is sent only when the simulation fails with the one expected error (`:201-212`), and both errors are fixed by then: budgets are frozen once funding closes (`requireSettleWindow`, `:165-170`), and `accepted_at` never changes, so a recorded transaction cannot flip into a real settlement. A successful simulation is never sent. The signed transaction is never returned to the caller. The route's 20/min limit and `singleFlight` bound the cost to fees (2 signatures + about 2,000 lamports of priority fee). Note: `attack/route.ts:18-19` sets no `maxDuration`, while recording waits up to 30 s and the other routes set 60 |
| Cluster token | Holds | HMAC-SHA256 over a fixed context and the cluster address, compared in constant time after a hex round trip (`cluster-token.ts:43-49`). The secret is derived from the deploy key unless set explicitly. Anyone can obtain a token by creating a cluster (6/min per IP, 1.84 million lamports of rent each, counted in M-4); the token proves who created the cluster, as intended |
| Run-time key derivation | Holds | `seed = sha256(deploy seed ‖ "unknot:" ‖ role)` (`scripts/lib/keys.ts:77-83`). The deploy keypair is checked for consistency (`:63-69`), errors never echo the secret (`derived-keys.ts:22-25`), and no variable is `NEXT_PUBLIC_`. Distinct roles are enforced at run time (`server-env.ts:77-87`). The program upgrade authority is a separate key that is not on Vercel (`docs/deploy.md:45-49`). Two notes, both unverified because the live/chain check was refused: `docs/IMPLEMENTATION_PLAN.md:312` still labels the deploy wallet "güncelleme yetkisi" (upgrade authority); and the IDL was uploaded at `672fffa`, before the authority was split off at `7e46f75`, so if its metadata authority is still the deploy wallet, a Vercel key leak could rewrite the on-chain IDL (no fund impact) |
| `/api/rpc` | Unchanged since `39d5add` | Single requests only, an allow-list of read methods, `getProgramAccounts` only for unknot, a 16 KB body limit and a 15 s upstream timeout. The shared-quota concern is under M-3 |
| Relay policy changes | Hold, except M-1 | The server templates are refused in every mode, before simulation (`relay-policy.ts:62,320-329`). Attack mode accepts ComputeBudget plus exactly one known non-template unknot instruction, and the simulation must fail at that instruction (`:430-456`, `relay.ts:108-121`); a flip can then only do one legitimate instruction (a claim after settle, an abort after the deadline), with rent under the cap. The parsed `createAccountAllowPrefund` is mapped (`kit-rpc.ts:122-127`) |
| Audit page, other rows | Hold | A row whose input is missing is unknown. Outstanding amounts are rebuilt backwards with a completeness check (`checks.ts:439-471`) and cross-checked against the event's previous outstanding (`:493-501`). Events are taken only from unknot's own frames, which another program cannot spoof (`events.ts:60-89`). An aborted round never gets the seal (the legs row is unknown). Only M-2 and M-3 break it |
| Peppol Invoice Response and PDF | Hold, except L-1 | Built in the browser, nothing uploaded. XML text is escaped (`invoiceResponse.ts:28-29`), zip paths are sanitised (`:108`; no traversal), and figures come from chain and the event; only invoice numbers come from local notes |
| `programs/` | No source change | `git diff 39d5add 98f19a3 -- programs/unknot/src` is empty. Review 1's checklist evidence stands at the same lines. `cargo clippy -p unknot --all-targets -- -D warnings` is clean, and CI now runs it (`.github/workflows/ci.yml`) |

## Relayer against plan §6a

| §6a rule | Implementation | Status |
| --- | --- | --- |
| 1. v0 without lookup tables; relayer is the fee payer at index 0 | `relay-policy.ts:255-273` | Matches |
| 2. Top-level programs unknot, ComputeBudget, ATA; CU ≤ 200k | `relay-policy.ts:280-330`. No top-level ATA, which is stricter than the plan | Matches |
| 3. Relayer only in the IDL `payer` position | `relay-policy.ts:215-249` | Matches |
| 4. Simulation; ≤ 0.01 SOL per transaction; inner-instruction rules | `relay-policy.ts:347-417`, `kit-rpc.ts:92-139` (H-1 of review 1 fixed) | Matches. The cap is per transaction, not per visitor (M-4) |
| 5. Attack mode: one unknot instruction besides ComputeBudget, failing at that instruction, not a server template | `checkAttackShape`, `relay.ts:108-121` | Matches |
| 6. Per-IP and per-cluster limits; read-only below 0.5 SOL | Per IP in the routes and per cluster in `relay.ts:80-92`, both in memory per instance. The floor applies only to `/api/relay` | Deviates: failed transactions count against a cluster (M-1); the server routes ignore the floor (H-1) |
| 7. Server templates bypass the policy and are never relayed | Server routes; refused in `/api/relay` in every mode | Matches |

## Review 1 findings: still fixed?

| ID | Status at `98f19a3` | Evidence |
| --- | --- | --- |
| H-1 (prefunded PDA lockout) | Fixed | `kit-rpc.ts:122-127` maps `createAccountAllowPrefund`; `app/test/relay-attack-parsed.test.ts:272` passes; `test_prefunded_member_round_pda_ok` passes |
| M-1 (attack-mode flip) | Fixed | `checkAttackShape` and the failing-instruction check; `app/test/relay-attack-mode.test.ts` passes |
| M-2 (client not regenerated) | Fixed | `packages/client/idl/unknot.json` is equal, as JSON, to the `target/idl/unknot.json` produced by `anchor build` at `98f19a3` (12 instructions). `set_ops_key` was relayed 15 times with 200 in the PoC |
| Coverage gaps | Closed | `test_sort_order_is_raw_bytes`, `test_token2022_no_ext_ok` and `test_prefunded_member_round_pda_ok` exist and pass; CI runs clippy and `attack-matrix.ts --check` |

## Reproduction

```
export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
node scripts/attack-matrix.ts --build --check      # exit 0, "attack matrix: all 18 rows pass"
cargo clippy -p unknot --all-targets -- -D warnings  # clean
cd app && node --test $(ls test/*.test.ts | grep -v e2e-local-validator)   # 107 tests, 107 pass
```

The PoCs are local scratch files from this review and are not committed. Run them from `app/`. The two validator scripts start their own `solana-test-validator` (RPC 28899, faucet 29900, gossip 28000-28040, which are not the e2e ports) with `target/deploy/unknot.so`, and call the real route handlers in process. The argument is a directory for the ledger.

```
node /tmp/claude-0/-home-user-unknot/441addb6-c500-5446-aedd-6b020ab9eb9d/scratchpad/review2/fund-drain.mjs <ledger-dir>     # H-1
node /tmp/claude-0/-home-user-unknot/441addb6-c500-5446-aedd-6b020ab9eb9d/scratchpad/review2/review2-poc.mjs <ledger-dir>    # M-4 (A1), H-1 variant (A2-A3), M-2 (B), M-3 (C)
node /tmp/claude-0/-home-user-unknot/441addb6-c500-5446-aedd-6b020ab9eb9d/scratchpad/review2/cluster-limit-dos.mjs           # M-1, offline
```

The outputs are next to the scripts: `fund-drain.log` and `run2.log`. The matrix log is `attack-matrix.log`.

## Attack matrix (`node scripts/attack-matrix.ts --build --check`)

Run at `98f19a3`, on a clean tree: exit 0.
- `tests/attacks.rs`: 21 passed
- `tests/checks.rs`: 24 passed
- `tests/flow.rs`: 8 passed
- Script output: "attack matrix: all 18 rows pass". `docs/attack-matrix.md` matches the run.

Every rejection is asserted by error code and by name, with every watched account byte-for-byte unchanged afterwards: 66 rejected attack transactions in 21 tests.

| # | Attack | Directed test(s) | Errors asserted (× rejected transactions) | Exists | Passes |
| --- | --- | --- | --- | --- | --- |
| 1 | Claim another member's share | `test_claim_redirect_rejected` | WrongPayoutAccount ×4, ConstraintSeeds (Anchor) ×1 | yes | yes |
| 2 | Claim twice | `test_double_claim_rejected` | AlreadyClaimed ×2 | yes | yes |
| 3 | Settlement over a member's budget | `test_overbudget_settle_rejected` | BudgetDeficit ×2 | yes | yes |
| 4 | Same invoice or same MemberRound twice in the lists | `test_duplicate_invoice_rejected`, `test_duplicate_member_rejected` | AccountsNotSorted ×1, AccountsNotSorted ×1 | yes | yes |
| 5 | MemberRound of an earlier, unclaimed round | `test_old_member_round_rejected` | WrongRound ×1 | yes | yes |
| 6 | Invoice of another cluster | `test_cross_cluster_invoice_rejected` | WrongCluster ×1 | yes | yes |
| 7 | Abort a settled, partly claimed round | `test_abort_settled_rejected` | WrongPhase ×2 | yes | yes |
| 8 | x above the outstanding amount | `test_exceeds_outstanding_rejected` | ExceedsOutstanding ×2 | yes | yes |
| 9 | Lock the round by creating its vault ATA first | `test_precreated_vault_ok` | BadVault ×1; liveness: open_round adopts the pre-created, pre-funded vault, then deposit, settle and claim work | yes | yes |
| 10 | Fake debt with a stolen ops key | `test_not_yet_eligible` (+ extra `test_stolen_ops_key_rotated`) | NotYetEligible ×2, InvalidInvoiceStatus ×1, DeadlinePassed ×1 (+ Unauthorized ×7, NotDebtor ×1) | yes | yes |
| 11 | Invoice not yet due | `test_not_due` | NotDue ×1 | yes | yes |
| 12 | Second registration with the same number | `test_duplicate_invoice_number` | AccountAlreadyInUse (System) ×1 | yes | yes |
| 13 | Take another seller's invoice address | `test_invoice_squat_rejected` | Unauthorized ×2, ConstraintSeeds (Anchor) ×1 | yes | yes |
| 14 | Invoice to oneself | `test_self_invoice_rejected` | SelfInvoice ×1 | yes | yes |
| 15 | Settlement by someone other than the solver | `test_nonsolver_settle_rejected` | NotSolver ×3 | yes | yes |
| 16 | Fake mint, vault or token program | `test_wrong_mint_rejected`, `test_fake_token_program_rejected` | UnsupportedMint ×4, BadVault ×4, WrongPayoutAccount ×1; InvalidTokenProgram ×8, InvalidProgramId (Anchor) ×2 | yes | yes |
| 17 | x not a multiple of one cent | `test_sub_cent_rejected` | NotCentMultiple ×6 | yes | yes |
| 18 | Lower an invoice during a round | `test_reduce_then_settle_fails_cleanly` | RoundAlreadyActive ×1, ExceedsOutstanding ×1 | yes | yes |

The matrix tests call the program directly, and every row holds. The fraud desk replays rows 1, 3, 10 and 12 live, through `/api/relay` attack mode and `/api/attack`, and the program refuses each of them as it does in the tests. Around the matrix:
- The row 10 defence (the veto) can miss its window in the UI flow (L-2).
- The Audit page that is meant to show these results can be pushed to FAILED (M-2) or to unknown (M-3) by a third party.

## Follow-up (2026-11-28, commit "fix: spec audit and security review 2")

Each fix has a test that failed before it and passes after it. No program change was needed.

| ID | Done | Test |
| --- | --- | --- |
| H-1 | `/api/sandbox/fund` never re-creates an ops token account that was closed (`AccountClosed`, from the address's history), funds at most 5 members; every server route that makes the relayer pay (cluster, add-member, fund, open-round, settle, attack) stops at the 0.5 SOL floor | `app/test/fund.test.ts` (H-1 ×4), `app/test/sandbox-limits.test.ts` |
| M-1 | A transaction counts against its clusters only after it has passed the simulation; a full cluster is still refused before simulation | `app/test/relay-cluster-limit.test.ts` "transactions that fail simulation do not use up the cluster's limit" |
| M-2 | Vault row: passes when the vault holds at least in − out and shows any surplus as received outside deposit_budget; a transaction with `Log truncated` makes the history unreadable (unknown) | `app/test/audit.test.ts` (M-2 ×2) |
| M-4 | At most 5 members (add-member route) and 30 invoices per cluster (relay, counted on chain), at most 10 clusters per IP per hour; `docs/deploy.md` corrected | `app/test/relay-cluster-limit.test.ts` "create_invoice stops at the sandbox's invoice cap", `app/test/sandbox-limits.test.ts` |
| L-1 | `parseRoundSettled` reads only lines written inside unknot's own frame (`parseUnknotEvents`) | `packages/client/test/settlement-events.test.ts` |
| L-2 | The fake invoice is due 400 days later; the veto is retried and confirmed on chain | `app/test/fraud-desk.test.ts` |
| Note: `/api/attack` maxDuration | `maxDuration = 60` | `app/test/sandbox-limits.test.ts` |
| Note: plan §312 wording | The deploy wallet is no longer labelled the upgrade authority; on devnet the authority is `HuNjr1WzeNbDGhTXfSx9F4HqydSykhMNHKuPp83zxpJ` (`solana program show`, 2026-11-28) | — |
| M-3 | Fixed. Audit reads settlement events by round and reconstructs solver balances from invoice histories. Remaining limitation: same-slot invoice ordering may still need cluster history. | `app/test/audit.test.ts` |
| Audit own RPC | Audit can use a user-chosen endpoint directly from the browser. The sandbox RPC is the default. | `app/test/audit-rpc.test.ts` |
| Invoice confirmation | The confirmation survives the cluster refresh and clears on acceptance, a new upload, or departure from the cluster. | `app/e2e/run.mjs` regression check (requires a validator) |
| IDL metadata authority | Not checked | — |
