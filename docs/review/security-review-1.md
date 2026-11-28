# Security review 1: `programs/unknot` and the relayer

Commit `caf3acc`, 2026-11-28. The reviewer did not take part in writing this code. The references are `docs/SPEC.md` (Hesap yapıları, Talimatlar, Değişmezler, Saldırı → test matrisi) and `docs/IMPLEMENTATION_PLAN.md` (§1.3–1.5, §6a, §7). No file in the repository was edited; only build output under `target/` was regenerated.

## Summary

- **Program (`programs/unknot/`): no critical, high or medium findings.** All eight checklist items and all seven invariants hold; the evidence is in the tables below.
- **Relayer (`app/app/api/_lib/`): one high and two medium findings.** H-1 and M-1 were reproduced on a local `solana-test-validator`, with the real route handlers running in-process.
- **Attack matrix: every one of the 18 rows has a directed test, and all pass.** `node scripts/attack-matrix.ts --build --check` exits 0, 50 of 50 program tests pass, and `docs/attack-matrix.md` is up to date.

| ID | Severity | Where | Title |
| --- | --- | --- | --- |
| H-1 | High | `app/app/api/_lib/kit-rpc.ts:119-131` | The relayer refuses every `init` of a prefunded PDA, so anyone can lock members out of rounds for about 0.0009 SOL per account |
| M-1 | Medium | `app/app/api/_lib/relay.ts:76-100` | Attack mode signs transactions whose effects were never checked; a time-dependent unknot error turns into an on-chain success that exceeds the per-transaction cap |
| M-2 | Medium | `packages/client/idl/unknot.json`, `packages/client/src/generated/`, `app/app/api/_lib/relay-policy.ts:298` | The client was not regenerated, so the relayer refuses `reduce_invoice` and `set_ops_key` (`UNKNOWN_INSTRUCTION`) |

## Findings

### H-1 (High): the relayer refuses every `init` of a prefunded PDA

**Where:**
- `app/app/api/_lib/kit-rpc.ts:119-131`: `normalizeInnerInstruction` rebuilds only parsed System `createAccount` and `transfer`, and ATA `create` and `createIdempotent`. Any other parsed instruction gets `UNKNOWN_TAG` plus every address it mentions (`:128-131`).
- `app/app/api/_lib/relay-policy.ts:363`: the tag-13 rule (`SYS_CREATE_ACCOUNT_ALLOW_PREFUND`, relayer at position 1) can match only compiled inner instructions. The RPC never returns System instructions in compiled form.

**Cause.**
- When the target address already holds lamports, Anchor 1.2.2 `init` and `init_if_needed` call System `CreateAccountAllowPrefund` (`anchor-syn-1.2.2/src/codegen/accounts/constraints.rs:1852-1878`). Plan §1.1 relies on exactly this to make prefunding harmless.
- In jsonParsed form, Agave returns this instruction as `{"type":"createAccountAllowPrefund","info":{source,newAccount,lamports,space,owner}}`.
- The normalizer does not map that type, so `checkSimulation` sees the relayer in an unknown System instruction and throws `FEE_PAYER_NOT_ALLOWED_HERE`.

**Attack (inputs → wrong result):**
1. The next round's address is predictable: Round = `["round", cluster, round_counter + 1]`. Member addresses are public, so `MemberRound = ["mr", round, member]` is known before the round opens.
2. The attacker sends 890,880 lamports (the rent-exempt minimum for a 0-byte account) to the MemberRound address of each member.
3. From then on, every relayed `deposit_budget` for those members is refused. Without a MemberRound a member cannot take part, and its invoices cannot enter the round (SPEC: "katılmayan üyenin faturaları tura giremez"). Demo Round 1 closes EUR 0 instead of EUR 33,000.
4. The same works, right after a sandbox cluster is created, for:
   - Invoice PDAs `["inv", cluster, seller, inv_key]`: the fixture numbers are fixed (`RST-2026-1000` … `ZDB-2026-1009`).
   - Member PDAs `["member", cluster, vat_hash]`: the fixture VAT numbers are fixed.

   Blocking a whole sandbox cluster (25 PDAs) costs about 0.022 SOL.
5. The block cannot be undone. A prefunded PDA is a System account that only unknot can sign for. Browser keys hold no SOL (SPEC), so the relayer is their only way to submit, and the lockout is permanent for that account.

The program itself handles prefunded accounts correctly; only the relayer layer breaks. This reopens the "lock the round by creating its address first" threat that the SPEC threat model lists as covered, on the path the SPEC makes Must ("the jury replays the whole flow without SOL").

**Evidence.** Local validator, real `/api/sandbox/cluster`, `/api/operator/*` and `/api/relay` handlers (`prefund-relay.mjs`):

| Step | Result |
| --- | --- |
| `create_invoice` via relay, fresh PDA | 200 |
| `create_invoice` via relay, PDA prefunded with 0.001 SOL | 422 `FEE_PAYER_NOT_ALLOWED_HERE`. Simulated inner instruction: `"type":"createAccountAllowPrefund"`, `source` = relayer, `lamports` 1,296,800 (rent 2,296,800 minus the prefund) |
| the same prefunded `create_invoice`, sent directly (relayer signs, no policy) | succeeds; the invoice exists |
| `deposit_budget(0)` via relay, fresh MemberRound | 200 |
| `deposit_budget(0)` via relay, prefunded MemberRound | 422 `FEE_PAYER_NOT_ALLOWED_HERE` |
| `deposit_budget(100)` sent directly, prefunded MemberRound | succeeds |
| `claim` (amount > 0) via relay, prefunded payout ATA | 200. Not affected: the ATA program uses transfer + allocate + assign, which the policy handles |

**Fix.** Map the parsed type in `normalizeInnerInstruction`. The existing rule at `relay-policy.ts:363` (relayer at position 1, caller unknot or the ATA program) then applies.

```ts
} else if (r.programId === SYSTEM_PROGRAM && type === "createAccountAllowPrefund") {
  accounts = info.source === undefined ? [info.newAccount] : [info.newAccount, info.source];
  data = new Uint8Array([13, 0, 0, 0]);
}
```

**Missing tests:**
- `app/test/relay-attack-parsed.test.ts`: "a parsed createAccountAllowPrefund funded by the relayer for unknot is accepted".
- `app/test/e2e-local-validator.test.ts`: a step "prefunded MemberRound and Invoice PDAs still go through the relay".
- `programs/unknot/tests/checks.rs`: `test_prefunded_member_round_pda_ok`. Plan §4.3's `test_prefunded_pda_init_ok` names both Round and MemberRound, but only the Round PDA is tested (`test_prefunded_round_pda_ok`).

### M-1 (Medium): attack mode signs and sends transactions whose effects were never checked

**Where:**
- `app/app/api/_lib/relay.ts:76-89`: when the simulation fails and the request has `attack: true`, `checkSimulation` (the lamport cap and the inner-instruction rules) is skipped, and `relayerSpend` is set to the fee alone.
- `app/app/api/_lib/relay.ts:94-100`: the transaction is then signed and sent with `skipPreflight`.
- `app/app/api/_lib/relay-policy.ts:404-424`: `attackFailure` looks only at the error code of the failing instruction. The transaction may carry any number of other unknot instructions.

The comment at `relay.ts:77-78` ("the relayer loses only the fee") and plan §6a-5 ("yalnızca ücret karşılığında") hold only if the transaction fails again on chain. A time-dependent or state-dependent unknot error does not have to.

**Attack (reproduced, `attack-flip.mjs`).** It uses the fact that the relayer accepts `init_cluster` and `open_round` signed by any operator key, with the relayer as `payer`.
1. Through the relay, the attacker runs `init_cluster` (operator = attacker, `min_window_s = 1`), then `open_round` with 1 s funding and 1 s settle windows.
2. In the second before `settle_deadline`, the attacker submits, with `attack: true`, a 944-byte transaction: `[abort_round (caller = a non-operator key), init_cluster × 8 (payer = relayer)]`.
3. The simulation (commitment `confirmed`) fails at instruction 0 with `DeadlineNotReached` (6013). The relayer records this as an attack failure, signs and sends.
4. The transaction lands in a later bank where `now >= settle_deadline`, so the abort succeeds and all eight inits run.

**Measured:**
- Normal path, the same 8 × `init_cluster`: refused with `LAMPORT_LIMIT_EXCEEDED` ("the relayer would spend 14775200 lamports; the limit is 10000000").
- Attack path: 1 of 30 rapid submissions succeeded on chain. The round was aborted, 8 of 8 clusters were created, and the relayer spent **14,770,200 lamports in that one transaction** (8 × 1,844,400 rent + 15,000 fee), 1.48 times the cap. The other 29 submissions failed on chain at 15,000 lamports each.

Other errors that can flip the same way:
- `WrongPhase` on a `claim` sent before its round settles.
- `Unauthorized` or `NotDebtor` after a `set_ops_key` the attacker controls.
- `InvalidInvoiceStatus` on a veto of an invoice the attacker accepts in between.

**Impact.**
- The relayer's devnet SOL drains past the per-transaction cap.
- The inner-instruction review is skipped for exactly the transactions an attacker crafts.
- The sandbox turns read-only once the relayer is below 0.5 SOL.
- No member funds are at risk, and the per-IP rate limit still applies.

**Fix:**
- In attack mode, accept exactly one non-ComputeBudget instruction, and require it to be `failure.instruction`. A flip can then do at most what one relayable instruction does, which stays within the cap.
- Refuse `init_cluster`, `open_round` and `settle_round` in the relayer. §6a-7 already treats these as server templates.

**Missing tests** (`app/test/relay.test.ts`):
- "attack mode refuses a transaction with more than one non-ComputeBudget instruction"
- "the relay refuses init_cluster, open_round and settle_round"

### M-2 (Medium): client not regenerated, so `reduce_invoice` and `set_ops_key` cannot be relayed

**Where:**
- `packages/client/idl/unknot.json` lists 10 instructions; `target/idl/unknot.json` from `anchor build` lists 12.
- `packages/client/src/generated/instructions/` has no `reduceInvoice.ts` or `setOpsKey.ts`.
- The relayer gets account names from the generated parsers (`packages/client/src/instruction-accounts.ts:23-36`), which return `null` for these two discriminators. `relay-policy.ts:298-299` then throws `UNKNOWN_INSTRUCTION`.
- Verified by passing every discriminator in the built IDL to `unknotInstructionAccountNames`: only these two are unknown.

**Wrong result:**
- A sandbox member whose ops key is stolen cannot rotate it: browser keys hold no SOL, and the relayer refuses `set_ops_key`. SPEC #12 exists for exactly this case ("çalınan işlem anahtarı için"; see also the extra row-10 test `test_stolen_ops_key_rotated`). The only defence left is veto, which works only inside the 15 s eligibility delay.
- `reduce_invoice` (SPEC #11, credit notes) is unusable the same way. No app screen calls either instruction.

This breaks the CLAUDE.md rule "Regenerate client after any IDL change: `pnpm codama`" and plan §5.1. The relayer fails closed, so no funds are at risk.

**Fix:** run `pnpm codama` and commit `packages/client/idl` and `packages/client/src/generated`.

**Missing tests:**
- `packages/client/test`: "client IDL matches target/idl/unknot.json". Alternatively, in CI: `pnpm codama && git diff --exit-code packages/client`.
- A relayer test that relays `set_ops_key`.

## Program checklist (items 1–8)

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Signers and constraints of every instruction match the SPEC table | Holds for all 12 instructions | `init_cluster.rs:9,11,34-52`; `add_member.rs:13,15,17,18,22-29,43-47`; `create_invoice.rs:13,15,18-26,32-39,50-53`; `accept_invoice.rs:11-17`; `open_round.rs:15,17,20-21,25-31,34-48,60-74`; `deposit_budget.rs:17-27,31-37,63-66,70-81`; `settle_round.rs:38` (`address = round.solver` → NotSolver); `claim.rs:71` (payer only, "Herkes"); `abort_round.rs:16,19,26-34`; `veto_invoice.rs:15-24,35`; `reduce_invoice.rs:21-28,35-47`; `set_ops_key.rs:14-18`. Error enum: the same 29 names in the same order as the SPEC. The plan §1.5 error mapping is followed. |
| 2 | `settle_round` remaining accounts | Holds | Counts: ≤ 6 legs (`:69`), `n_mr = remaining − legs`, ≤ 12 (`:71-76`). Owner == program and writable (`:193-195`), discriminator (`:199-201`), then `try_from` (`load_writable`, `:186-205`). Strictly ascending raw bytes per list (`:208-214`). Back-references `mr.round == round` (`:84`) and `inv.cluster == round.cluster` (`:94`). Leg indices out of range, or `mrs[d].member != inv.debtor` / `mrs[s].member != inv.seller`, give MemberMismatch (`:110-119`). Distinct discriminators keep the two lists disjoint and keep Cluster and Round out of both. Check order matches plan §1.4. A settlement with zero legs is accepted (Settled, `total_x = 0`), which "at most 6" allows. |
| 3 | Budget rule, ΣΔ, x caps, eligibility | Holds | `funding_deadline <= now < settle_deadline`, `active_round == id` (`:56-62`). `accepted_at + delay <= cutoff` (`:99-103`). `due_ts <= cutoff` (`:104`). `x > 0` and `x % 10_000 == 0` (`:105-108`). `x <= outstanding` (`:109`). Checked i128 deltas (`:124-139`). `net + Δ >= −budget` for every MemberRound (`:141-146`). ΣΔ == 0 (`:149`): already true by construction, kept as a guard. Budgets are frozen before settlement, because deposits need `now < funding_deadline` (`deposit_budget.rs:63-66`). |
| 4 | `claim` | Holds | `destination` is the first field, so its `address = ATA(payout_owner, cluster.mint, cluster.token_program)` check is the first constraint (`claim.rs:27-33`); only Anchor's own deserialization runs earlier. `claimed` is checked (`:51`) and set before the CPI (`:93`). Settled pays `budget + net` with i128 → u64 via `try_from` (`:81-86`); Aborted pays `budget` (`:87`). Amount 0: no ATA and no transfer (`:95`). Round PDA signer seeds `["round", round.cluster, id_le, bump]` (`:117-122`) match `open_round.rs:29` and the stored canonical bump. |
| 5 | Abort only from Funding; vault; mint and token program pinned | Holds | `abort_round.rs:19` (Funding → otherwise WrongPhase); non-operators also need `now >= settle_deadline` (`:26-32`). Vault: `create_idempotent`, then owner, mint and token program are checked (`open_round.rs:96-112`, `vault.rs:9-30`); `test_precreated_vault_ok`. Mint and token program are fixed at `init_cluster.rs:33-47` and enforced by `address` constraints in `open_round.rs:34,37,44`, `deposit_budget.rs:43,53,56` and `claim.rs:29,58,64,67`. |
| 6 | Checked arithmetic, no unwrap/expect, conversions, closing | Holds | No `unwrap`, `expect`, `panic!`, `as` casts, `unsafe`, `close` or `realloc` in `programs/unknot/src`. `cargo clippy -p unknot --lib` passes with the lints denied in `lib.rs:6-12`; note that CI (`.github/workflows/ci.yml`) never runs clippy, so those lints are not enforced. `overflow-checks = true` is set in the workspace release profile. The only i128 → u64 conversion is `claim.rs:85` (`try_from`). Invoice and Round accounts are never closed. |
| 7 | Can a payer-only signer cause unintended state changes? | Program: no. Relayer: H-1, M-1 | `payer` is only the funding account of `init` / `init_if_needed` and of the ATA `create_idempotent` CPIs (`open_round.rs:96-106`, `claim.rs:104-114`). It is never a token authority: deposit uses `ops` (`deposit_budget.rs:106`), claim uses the round PDA (`claim.rs:130`). `claim` is the only instruction whose sole signer is the payer, and its effects are fixed by the SPEC ("Herkes"). Relayer side: the policy matches §6a except where H-1 and M-1 show otherwise (table below). |
| 8 | `reduce_invoice`, `set_ops_key` | Program matches SPEC #11 and #12; not reachable through the relayer (M-2) | `reduce_invoice.rs:21-47` (active_round == 0, 0 < amount ≤ outstanding, cent multiple, InvoiceReduced event at `:49-53`); `set_ops_key.rs:14-26`. Tests `test_reduce_then_settle_fails_cleanly`, `test_reduce_invoice_checks`, `test_set_ops_key_checks` and `test_stolen_ops_key_rotated` pass. |

## Invariants (Değişmezler)

| # | Invariant | Enforced by |
| --- | --- | --- |
| 1 | Token conservation; no token leaves to a non-member account | The only outgoing transfer is `claim.rs:123-136`, to `destination` = ATA(`member.payout_owner`) (`:27-33`). Deposits move tokens only into the vault (`deposit_budget.rs:99-110`). |
| 2 | Vault sufficiency | A budget is the vault-balance increase (`deposit_budget.rs:92-119`). Claims add up to Σbudget + Σnet = `total_budget`: ΣΔ = 0, and MemberRounds left out of the settlement keep net 0. |
| 3 | net ≥ −budget | `settle_round.rs:141-146` |
| 4 | Σnet = 0 | `settle_round.rs:147-149` |
| 5 | Paid = closed | One instruction writes both `outstanding −= x` and `net += Δ` (`settle_round.rs:153-168`). |
| 6 | Outstanding ≥ 0 | `settle_round.rs:109` and `:155-157`; `reduce_invoice.rs:40-47` |
| 7 | One claim per member and round, only to the member's own payout ATA | `claim.rs:27-33,51,93` |
| — | State machine | Funding → Settled (`settle_round.rs:170`) or Aborted (`abort_round.rs:37-38`). Both are final: settle and abort need Funding, claim needs Settled or Aborted. |

## Relayer against plan §6a

| §6a rule | Implementation | Status |
| --- | --- | --- |
| 1. v0 without lookup tables; relayer is the fee payer at index 0 | `relay-policy.ts:238-247` (legacy messages are accepted too) | Matches |
| 2. Top-level programs unknot, ComputeBudget, ATA; CU ≤ 200k; the fee counts toward 0.01 SOL | `relay-policy.ts:261-313`. No top-level ATA is allowed (stricter than the plan). The CU cap is checked only when SetComputeUnitLimit is present; the priority fee stays bounded by the lamport cap either way. | Matches |
| 3. Relayer only in the IDL `payer` position; never anywhere else, in remaining accounts, or in a token instruction | `relay-policy.ts:196-230`. Also accepts `init_cluster`, `open_round` and `settle_round` from any operator (see M-1). | Matches the text; enables M-1 |
| 4. Simulation; ≤ 0.01 SOL per transaction; inner-instruction rules | `relay-policy.ts:318-388`, `kit-rpc.ts:28-55,92-133`. The fee is counted twice, which errs on the safe side. Parsed `createAccountAllowPrefund` is not mapped. | Deviates (H-1) |
| 5. Attack mode: a failed simulation with an unknot error is recorded "for the fee only" | `relay.ts:76-100` | Deviates (M-1) |
| 6. Per-IP and per-cluster limits; read-only below 0.5 SOL | Per IP only (`relay/route.ts:24`): first `X-Forwarded-For` entry, in memory per instance (safe on Vercel, which sets the header itself). Read-only floor at `relay.ts:64-71`. | Partly: no per-cluster limit |
| 7. Server templates (init_cluster, open_round, settle, faucet) bypass the policy | Signed by the server routes directly | Matches |
| — Relayer signs last | `relay.ts:94-95`, `relay-policy.ts:249-254` | Matches |

## Reproduction

```
export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
anchor build
cargo clippy -p unknot --lib                     # no warnings
node scripts/attack-matrix.ts --build --check    # exit 0, "attack matrix: all 18 rows pass"
```

The PoCs for H-1 and M-1 are local scratch files from this review and are not committed. Each one starts its own `solana-test-validator` (RPC port 28899) with `target/deploy/unknot.so` and calls the real route handlers in-process. The argument is a directory for the ledger.

```
node /tmp/claude-0/-home-user-unknot/441addb6-c500-5446-aedd-6b020ab9eb9d/scratchpad/exp/prefund-relay.mjs <ledger-dir>
node /tmp/claude-0/-home-user-unknot/441addb6-c500-5446-aedd-6b020ab9eb9d/scratchpad/exp/attack-flip.mjs <ledger-dir>
```

Coverage gaps outside the matrix:
- Plan §4.3 lists `test_sort_order_is_raw_bytes` and `test_token2022_no_ext_ok`; neither exists. The Token-2022 no-extension happy path, including the 170-byte vault, is untested.
- The MemberRound half of `test_prefunded_pda_init_ok` is missing.

## Attack matrix (`node scripts/attack-matrix.ts --build --check`)

Run on 2026-11-28 at `caf3acc`: exit 0.
- `tests/attacks.rs`: 21 passed
- `tests/checks.rs`: 22 passed
- `tests/flow.rs`: 7 passed
- Script output: "attack matrix: all 18 rows pass". `docs/attack-matrix.md` matches the run.

Every rejection below was asserted by error code and by name, and every watched account was byte-for-byte unchanged afterwards: 66 rejected attack transactions in 21 tests.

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

The matrix tests call the program directly, and there every row holds. Through the relayer it differs:
- Row 9's kind of attack, locking an account by creating its address first, still works for MemberRound, Invoice and Member PDAs (H-1).
- The key rotation behind row 10 and the reduction in row 18 cannot be submitted at all (M-2).

## Durum

Status of every finding and coverage gap above. "Follow-up commit" is the commit titled `fix(relay): security review 1 follow-ups`, which also adds this section.

| ID | Status | Closed by | Tests |
| --- | --- | --- | --- |
| H-1 | Closed | `39d5add` (`fix(program): security review 1`) | `app/test/relay-attack-parsed.test.ts`: "parsed createAccountAllowPrefund: the relayer may fund the init of a prefunded PDA". `app/test/e2e-local-validator.test.ts`: "sandbox end to end on a local validator: two demo rounds through the API routes" (one prefunded invoice PDA and one prefunded MemberRound per round go through the relay). `programs/unknot/tests/checks.rs`: `test_prefunded_member_round_pda_ok` |
| M-1 | Closed | Follow-up commit | `app/test/relay-attack-mode.test.ts`: "M-1 PoC: an abort that fails before the deadline cannot carry eight init_cluster past the lamport cap" (red before the fix: the flipped transaction cost the relayer 14,765,200 lamports against a 10,000,000 cap), "attack mode refuses a transaction with more than one non-ComputeBudget instruction", "attack mode refuses init_cluster, open_round and settle_round, even alone", "attack mode still records one failing instruction (plus ComputeBudget), and a flip stays within the cap" |
| M-2 | Kapatıldı: `21e8da2` (pnpm codama, reduceInvoice ve setOpsKey üretildi) | `21e8da2` (`feat(app): rope graph, liquidity slider and funded round 2`) | The regenerated client names both instructions (`packages/client/src/generated/instructions/reduceInvoice.ts`, `setOpsKey.ts`), so the relayer accepts them without a policy change: account names come from the generated parsers, and `set_ops_key` is rate-limited by its Member account |
| §6a-6 | Closed | Follow-up commit | `app/test/relay-cluster-limit.test.ts`: "per cluster: the request over the limit is refused before simulation; other clusters are unaffected", "per cluster: default limit, overridable by UNKNOT_RELAY_CLUSTER_LIMIT_PER_MINUTE", "per cluster: accept_invoice names no cluster and is scoped by its debtor Member" |
| Checklist 6 (clippy not in CI) | Closed | Follow-up commit | `.github/workflows/ci.yml`, job `program`: step "Clippy (program and tests)" runs `cargo clippy -p unknot --all-targets -- -D warnings` after `anchor build` |
| Plan §4.3 `test_sort_order_is_raw_bytes` | Closed | Follow-up commit | `programs/unknot/tests/checks.rs`: `test_sort_order_is_raw_bytes` |
| Plan §4.3 `test_token2022_no_ext_ok` | Closed | Follow-up commit | `programs/unknot/tests/flow.rs`: `test_token2022_no_ext_ok` (both demo rounds on a Token-2022 mint without extensions; 170-byte vault and payout ATAs) |
| Plan §4.3 `test_prefunded_pda_init_ok`, MemberRound half | Closed | `39d5add` | `programs/unknot/tests/checks.rs`: `test_prefunded_member_round_pda_ok` |

What changed:
- **Relay templates** (commit `fix(relay): never relay init_cluster, open_round, settle_round`): `/api/relay` refuses these three instructions in every mode, before simulation (`SERVER_INSTRUCTION`); the server sends them from its own routes. Test: `app/test/relay-server-instructions.test.ts`.
- **M-1** (`app/app/api/_lib/relay-policy.ts`: `checkAttackShape`; `app/app/api/_lib/relay.ts`):
  - With `attack: true`, a transaction may hold ComputeBudget instructions plus exactly one other instruction. That instruction must be a known unknot instruction other than `init_cluster`, `open_round` or `settle_round`. This is checked before simulation.
  - The simulation must fail at that instruction (`failure.instruction`).
  - If the error flips on chain, the transaction does what one relayable instruction does. Its rent is at most one ATA or one account (under 0.0025 SOL), so it stays within the cap.
  - Outside attack mode the relayer still accepts these three instructions, after simulation and within the 0.01 SOL cap; none of the app's screens relay them. The review's suggested fix refused them in every mode, but this change refuses them only in attack mode, as requested.
- **§6a-6** (`relayScopes` in `relay-policy.ts`, limit in `relay.ts`):
  - The limit is applied after the static checks and before the balance read and simulation, on top of the per-IP limit in the route.
  - Key: the `cluster` account of each unknot instruction. `accept_invoice` and `set_ops_key` have no cluster account, so the key is their Member account, which is itself a PDA of one cluster.
  - Default: 60 per minute per cluster, set with `UNKNOT_RELAY_CLUSTER_LIMIT_PER_MINUTE`. Like the per-IP limit, it is kept in memory per instance. A rejection is a `RATE_LIMITED` (429) whose details include `retryAfterS`. The `Retry-After` header is set only by the per-IP limit.
- **Test fixture** (`programs/unknot/tests/common/mod.rs`): `Fixture::bare_with`, `with_members_on` and `with_accepted_invoices_on` take the token program. The fixture's helpers (vault, deposits, claims, payout ATAs, minting) use `Fixture::token_program`. Every existing test still uses SPL Token.

Verification, run at the follow-up commit:
- `cargo test -p unknot`: 21 + 24 + 8 passed.
- `cargo clippy -p unknot --all-targets -- -D warnings`: clean.
- `node scripts/attack-matrix.ts --build --check`: exit 0, "attack matrix: all 18 rows pass".
- `pnpm -r typecheck`: clean.
- `pnpm -r test`: app 67/67 after rebasing on `21e8da2` (the local-validator e2e ran), client 20/20, solver 12/12, ubl 42/42.
