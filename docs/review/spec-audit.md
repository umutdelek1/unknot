# Spec audit: Unknot

- **Commit audited:** `98f19a3` (main, "feat(app): Peppol invoice responses and settlement notices")
- **Date:** 2026-11-28
- **Checked against:** `docs/SPEC.md` (the Must row of "Özet ve kapsam", "İstemci, arayüz ve doğrulama sayfası", "Demo akışı ve video senaryosu", "Repo ve README kontrol listesi", "Kullanılmayacak ifadeler"), `docs/DESIGN.md` §10–§11, `CLAUDE.md`.

> The `spec-auditor` subagent (read-only, no context from the session that wrote the code) produced this report. It
> returned the text instead of writing the file, so the main session saved it here unchanged. What was done about each
> item is in "Follow-up" at the end.

## Summary

The program, solver, parser, attack tests and devnet deploy all pass. The demo numbers come from chain data and no secrets are committed. What fails is mostly what judges see first:

1. **README checklist: FAIL.** Six of the eight items are missing.
2. **CI is red at HEAD.** README reproduce step 2 also fails on a clean clone.
3. **Video scene 5 cannot be filmed as scripted.** The payout-theft attempt is disabled once the round has settled.
4. **Video scene 3 (upload, then the debtor accepts) is not possible with the demo data.** The upload/accept path has no test.
5. **The cluster panel has no graph,** which the spec lists as Must.
6. **Demo risk:** the "ineligible invoice" attack can leave a fake €5,000 invoice behind and change Round 2's figures.

## Commands run (evidence)

| Command | Result |
| --- | --- |
| `cargo test -p unknot` | 53 passed, 0 failed: `attacks.rs` 21, `checks.rs` 24, `flow.rs` 8. `test_demo_round1_matches_reference` and `test_demo_round2_matches_reference` pass (821-byte tx, about 20,000 CU) |
| `node scripts/attack-matrix.ts --check` | `attack matrix: all 18 rows pass`, exit 0 |
| `pnpm test` in `packages/solver` / `ubl` / `client` | 12/12, 42/42, 33/33 |
| App tests: `node --test` on every `app/test/*.test.ts` except `e2e-local-validator.test.ts` (excluded on purpose because it starts `solana-test-validator`) | 107 tests, 105 pass, **2 fail**: `notices.test.ts:180` and `:205`, `ENOENT … app/public/pdf-fonts/fraunces-latin-500-normal.ttf` |
| `pnpm --filter ./packages/solver lp-crosscheck` | `500 cases, 500 equal, 0 different` |
| My own script running `solve()` on `reference-models/demo_expected.json` | Round 1: x = [9000,0,3000,0,3000,9000,0,6000,0,3000], closed 33,000, cash 0, 6 invoices. Round 2: x = [13900,1050,6450,9000,4500,3000,0,0,0,0], closed 37,900, cash 15,400, claims S1 3,100 / L 13,500 / others 0. Total 70,900. Every value matches the reference |
| `gh run view 46131836297` (CI on 98f19a3) | `program` job passed (anchor build, clippy `-D warnings`, cargo test, attack matrix). **`js` job failed** at `pnpm -r test` on the same two PDF tests. Run 46144616679 on `origin/main` 40397c8 also failed |
| Read-only devnet reads | Program `EKint63…Qri6k` exists. Its ProgramData sha256 `399eefda…9030be` equals local `target/deploy/unknot.so` and `docs/devnet-run.md:6`. The IDL account `73Mrqm…` exists under the Program Metadata program. Relayer holds 5.84 SOL |
| Live sandbox GETs | `/`, `/round`, `/round/next`, `/audit` return 200 (client-rendered). `/styleguide` returns 404. `/pdf-fonts/…ttf` returns 200, so the HEAD build is deployed |

## A. Must items

| # | Item | Status | Evidence |
| --- | --- | --- | --- |
| A1 | Anchor program: 10 instructions, round closes in one transaction | PASS | `programs/unknot/src/lib.rs:31-119` (10 Must plus `reduce_invoice` and `set_ops_key`); `settle_round.rs`; cargo tests above |
| A2 | Error names match the SPEC list | PASS | `errors.rs` has the same 29 names in SPEC order. DuplicateInvoice is mapped in the UI (app test "System error 0 counts only inside create_invoice") |
| A3 | Events `RoundSettled {round, (invoice, x, prev), total_x}` and `Claimed` | PASS | `events.rs:67-85` |
| A4 | Deterministic solver gives the demo x vectors | PASS | Solver tests, LP cross-check and my independent run above |
| A5 | Peppol BIS 3 UBL parser | PASS | `packages/ubl` 42/42 |
| A6 | Browser keys for 5 firms; relayer pays | PASS | `app/lib/sandbox/setup.ts:89-91` makes fresh keys per cluster; the relayer is the fee payer in `tx.ts` |
| A7 | Cluster panel: 5 cards, "Create new cluster", graph with faded closed edges (static graph is Must) | **PARTIAL** | `ClusterScreen.tsx:5` ("the static debt table stands in here") and `:218-222` render a `DebtTable`. The rope graph only exists on the round screen (`RoundScreen.tsx:310`) |
| A8 | Invoice upload; debtor reads amount, due date and verified seller name from chain | **PARTIAL** | The code is there: `InvoiceUpload.tsx`, and `AwaitingAcceptance.tsx:15-17, 55` reads from chain. But `setup.ts:137-151` creates and accepts all 10 demo invoices in one transaction, and no other fixture exists. Nothing in `app/test` or `app/e2e/run.mjs` calls `planUpload` or `acceptInvoice` |
| A9 | Round screen: live numbers, budgets (0 included) automatic, countdown from chain clock | PASS | `RoundScreen.tsx:68-79` (automatic deposits), `:139`, `:170`, `:445`; `SandboxProvider.tsx:157-162` (chain clock) |
| A10 | Attack panel: 4 buttons, simulated first, Anchor error name and Explorer link | PASS (demo caveats in H) | `app/lib/sandbox/attacks.ts:50-75`; `FraudDesk.tsx:155-171`; app tests 1-9 |
| A11 | Audit page: no wallet, mr.round filter, events, Σnet = 0, claims = budget + net, x ≤ previous outstanding, total, solver re-run, Explorer link per row | PASS | `app/lib/audit/read.ts:115-125`; `checks.ts` (9 checks, 19 evidence links); app tests 10-24 |
| A12 | One directed test per attack-matrix row | PASS | 18/18 rows; all 20 SPEC test names exist |
| A13 | Devnet deploy | PASS | On-chain bytes equal the local build (above) |

## B. Demo numbers come from chain data: PASS

- Debt closed: `RoundScreen.tsx:139` uses `r.totalX` (Round account).
- Cash used: `:170` uses `cashUsed(view.memberRounds)`, the sum of positive nets.
- Claims: `:445` uses `claimAmount`, which is budget + net from the MemberRound (`derive.ts:146-150`).
- Outstanding: `ClusterScreen.tsx:96, 108` sum the Invoice accounts.
- Round 2 budgets: `defaultBudgets(view.invoices)` (`packages/client/src/liquidity.ts:35-38`).
- Notices and audit read the `RoundSettled` / `Claimed` events.
- A grep for 33,000 / 37,900 / 15,400 / 3,100 / 13,500 / 199,000 / 128,100 / 16,600 / 70,900 in `app/` finds them only in `components/styleguide/*` (that route is 404 in production) and in tests/e2e/scripts, which compare against `demo_expected.json`.

## C. No keypairs or secrets: PASS

- `git ls-files | grep -Ei 'keypair|id.json|\.env'` returns only `app/.env.example`, and every value in it is empty.
- Git history (`--diff-filter=A`) shows the same.
- `.gitignore` covers `id.json`, `*-keypair.json`, `.env`, `.env.*` and `target/`.
- No 64-byte key arrays or RPC API keys in tracked files. `scripts/devnet.json` holds public addresses only.

## D. Program hygiene: PASS

- No `unwrap(` / `expect(` / `panic!` in `programs/unknot/src`.
- `lib.rs:6-12` denies `clippy::unwrap_used`, `expect_used`, `panic`, `indexing_slicing` and `arithmetic_side_effects`. CI clippy with `-D warnings` passed on 98f19a3.
- `Cargo.toml` `[profile.release] overflow-checks = true`.
- No scaffold leftovers (no `initialize`, "hello" or TODO).
- No `close =`; Invoice and Round accounts are never closed.
- Transfers use `token_interface::transfer_checked`.
- Amount 0 skips the transfer and ATA creation (`claim.rs:95`, `deposit_budget.rs:86`).

## E. Forbidden wording (SPEC "Kullanılmayacak ifadeler", DESIGN §10, CLAUDE.md): PASS for user-visible text

- **Searched in `app/` and `README.md`:** first, unrivaled, private, pseudonymous, anonymous, provably optimal, Peppol integrated/certified, legally final, MiCA, "Cycles only enterprise", revolutionary, seamless, magic, Awesome/Oops, savings figures.
- **Only hits:** "first" used as an ordinal in code comments, plus one API error string, `app/app/api/_lib/attack.ts:141` "create one first". That is not a claim; rewording it is optional.
- **Required wording is present:** "Peppol BIS 3 UBL compatible" (`README.md:9`, `SettlementNotices.tsx:78`). The slider badge reads "Simulation — nothing is written on-chain" (`LiquiditySlider.tsx:43`). README calls the figures a simulation (`README.md:5`).

## F. README checklist, in SPEC order

| # | Item | Status | Evidence |
| --- | --- | --- | --- |
| 1 | One sentence + video link + sandbox link | **FAIL** | There is a sentence (`README.md:3-5`). No video link and no `unknot-umut-28c4.vercel.app` link anywhere in the repo |
| 2 | Program ID with Explorer link, submission tag, solana-verify hash, local build hash | **FAIL** | None of these are in README. The program ID is only in `Anchor.toml`, `scripts/devnet.json` and `docs/devnet-run.md`. The hash is only in `docs/devnet-run.md:6`. `git tag --list` is empty; there is no solana-verify run (plan S18 defers it to Sunday) |
| 3 | Reproduce in three commands | PARTIAL | Present at `README.md:12-18`, but command 2 fails on a clean clone (see G6) |
| 4 | Instruction table (signers, accounts) and state diagram | **FAIL** | Missing |
| 5 | Attack → test file → error code table | PARTIAL | Only a link to `docs/attack-matrix.md`, which has the table but is written in Turkish |
| 6 | Trust model and limitations (operator trusted, no privacy, legal settlement needs a contract, upgrade authority held by the team) | **FAIL** | Missing. The SPEC "Aktörler" section also says README must state that the operator is trusted |
| 7 | Prior work (Monad prototype repo, commit, date, what moved, what is new; Fleischman–Dini, Cycles) | **FAIL** | Missing |
| 8 | Related work (AJPES, Cycles / Cycles Pay, NetWrap) | **FAIL** | Missing |
| — | SPEC "İkinci aşama": sandbox link at the top, steps "Create new cluster → Round 1 → Round 2 → Fraud desk → Audit", program ID, commit tag | **FAIL** | Missing |
| — | Scaling path (README-only per SPEC) | **FAIL** | Missing |
| — | Backup plan: same flow on a local validator with one command | PASS | `README.md:16` `pnpm e2e:local` |

## G. Code checklist ("Kod")

| # | Item | Status | Evidence |
| --- | --- | --- | --- |
| G1 | No keypair files; .gitignore | PASS | Section C |
| G2 | Toolchain and lock files pinned | PASS | `rust-toolchain.toml` 1.89.0; `Anchor.toml` anchor 1.2.2 / solana 4.1.2; `Cargo.lock` and `pnpm-lock.yaml` committed |
| G3 | No unwrap, checked arithmetic, overflow-checks | PASS | Section D |
| G4 | Scaffold leftovers removed | PASS | Section D |
| G5 | IDL on chain; RoundSettled and Claimed defined | PASS | Program Metadata IDL account exists; `events.rs` |
| G6 | CI: build + program tests + solver tests in one command | **FAIL at HEAD** | `ci.yml:24-25` runs `pnpm -r test` before `pnpm -r build`. At 98f19a3 the app `test` script did not run `sync-fixtures.mjs`, so `public/pdf-fonts` (git-ignored) is missing and two tests fail. Local `998167b` adds `sync-fixtures` to the test script but is unpushed; `origin/main` CI is still red |
| G7 | Demo UBL passed a Peppol validator; marked fictional | PARTIAL | Marked fictional (`inv-00-S1-to-M.xml:2,12`). There is a validator script for Invoice Responses (`scripts/validate-invoice-responses.sh`, T111) but no record of the 10 invoices passing BIS Billing 3 validation |
| G8 | Prior code added after the start as one tagged commit | **FAIL** | No tags. `4ad0a1b` "Add files via upload" brought in `packages/solver` and `reference-models`, untagged and not explained |

## H. Demo flow walk-through (video scenes)

| Scene | Status | Evidence |
| --- | --- | --- |
| 1–2 Hook, problem, market | Slides only (n/a) | — |
| 3 Upload a UBL invoice, debtor accepts the chain amount; Round 1 closes 33,000 with no cash | PARTIAL | Round 1 works: e2e checks €33,000 and the rope graph's cycles; `docs/devnet-run.md` records a devnet run. Upload and accept cannot be shown without changing the demo numbers (see A8) |
| 4 Budgets at 10% (16,600), then BudgetDeficit and NotYetEligible | PASS with a risk | Defaults are checked in e2e (`run.mjs:359-360`); attacks are at `attacks.ts:163-251`. Risk below (H-risk) |
| 5 Honest close 37,900 with 15,400; 199,000 → 128,100 on screen; attempt on L's 13,500 → WrongPayoutAccount; S1 and L claim; slider 0→30% labelled simulation | **PARTIAL** | 37,900 / 15,400 / claims / slider pass. **The WrongPayoutAccount attempt after settlement is impossible**: `FraudDesk.tsx:45` enables buttons only when `phase === "closed-funding"`, `derive.ts:156` returns `"settled"`, and `FraudDesk.tsx:113` then says "This round is closed". Before settlement L has nothing to claim, so the shot loses its point. "199,000 → 128,100" is not on the round screen; only the cluster screen shows €128,100 |
| 6 Audit with no wallet; all checks green; solver re-run matches | PASS | Section A11 |
| 7 Closing | Slide (n/a) | — |

## Failing and partial items: why each matters, and a one-line fix

1. **README checklist (F1, F2, F4, F6, F7, F8, the jury steps and the scaling path).**
   - *Why it matters:* SPEC says judges look at these in the first two minutes. Right now they cannot find the sandbox, the video, the program ID or the trust model.
   - *Fix:* Add, in SPEC order:
     - the one-line pitch with video and sandbox links;
     - program ID linked to Explorer, the local build hash `399eefda…9030be`, and the tag and solana-verify hash once Sunday's freeze is done;
     - the reproduce section (already there);
     - an instruction/signer/account table and the 3-state diagram;
     - an English attack → test → error table;
     - trust model and limitations;
     - prior work and related work;
     - the jury steps, with attacks run *inside Round 2 before Settle*;
     - the scaling path.

2. **CI red / README reproduce command 2 fails (G6, F3).**
   - *Evidence:* `app/test/notices.test.ts:181-183` reads `app/public/pdf-fonts/*`, which only `app/scripts/sync-fixtures.mjs` creates. CI run 46131836297 shows the ENOENT.
   - *Why it matters:* judges see a red CI badge and a failing reproduce step.
   - *Fix:* push `998167b` (the app `test` script runs `sync-fixtures.mjs` first) and confirm CI turns green.

3. **Scene 5 payout-theft attempt is disabled after settlement (H5).**
   - *Why it matters:* the spec's strongest moment (WrongPayoutAccount against L's €13,500) cannot be shown as scripted.
   - *Fix:* keep the "claim" row of the Fraud desk enabled while the round is Settled and the victim has not claimed. `claim.rs:27-33` checks the destination first, and relay attack mode already allows a lone `claim`.

4. **Upload → accept cannot be shown with demo data and has no test (A8, H3).**
   - *Why it matters:* it is a Must screen and part of scene 3. Dropping any demo XML now gives DuplicateInvoice. A new 11th invoice would change 33,000 / 37,900.
   - *Fix:* have "Create new cluster" register 9 invoices and offer the 10th XML for the user to drop and the debtor to accept on the desk, and add that step to `app/e2e/run.mjs`.

5. **Cluster panel has no graph (A7).**
   - *Why it matters:* SPEC marks the static graph Must, and DESIGN §8.1 puts the rope graph on the cluster screen.
   - *Fix:* render `<RopeGraph>` with `playKey={null}` on `ClusterScreen` next to or instead of `DebtTable`.

6. **H-risk: the "ineligible invoice" attack can leave a live fake invoice.**
   - *Evidence:* `attacks.ts:205` makes the fake S2→M €5,000 invoice due 30 days ago. The veto is best effort (`:233-243`) and must land within 15 s (`app/app/api/sandbox/cluster/route.ts:29`).
   - *Why it matters:* if a judge runs the desk in Round 1 and the veto misses on slow devnet, the invoice becomes eligible in Round 2. It forms a cycle with M→S2, so Round 2 no longer closes 37,900.
   - *Fix:* give the fake invoice a due date after the demo. `settle_round.rs:103-104` checks eligibility before the due date, so the attack still returns NotYetEligible, and the honest solver later skips the invoice as not due.

7. **Prior work not tagged (G8).**
   - *Why it matters:* judges cannot tell hackathon work from pre-existing code (the solver arrived in the first upload).
   - *Fix:* tag `4ad0a1b` (for example `prior-work`) and describe it in the README "Prior work" section.

8. **No evidence that the demo UBL passed a Peppol validator (G7).**
   - *Why it matters:* it is a checklist item and backs the "Peppol BIS 3 UBL compatible" claim.
   - *Fix:* run the 10 fixtures through the BIS Billing 3 Schematron (same toolchain as `validate-invoice-responses.sh`) and record the result in `packages/ubl/README.md`.

9. **Minor, but relevant to judging.**
   - (a) The audit page reads chain data only through the operator's `/api/rpc` proxy (`app/lib/sandbox/chain.ts:33-35`), which weakens "verify without trusting anyone". *Fix:* allow an optional `?rpc=` override on `/audit`.
   - (b) `README.md:4` says the program "checks every cycle", but it checks legs, budgets and Σnet = 0. *Fix:* say "every leg, budget and payout".
   - (c) The round screen does not show 199,000 → 128,100. *Fix:* show outstanding before and after on the settled round, computed from `RoundSettled.prev_outstanding`.

## Follow-up (2026-11-28, commit "fix: spec audit and security review 2")

Each fix has a test that failed before it and passes after it (red, then green). The e2e lines are checks in
`app/e2e/run.mjs`; the red run used the pre-fix code at `998167b`, the green run is `pnpm e2e:local`.

| Item | Done | Evidence |
| --- | --- | --- |
| 1 README checklist | Rewritten in SPEC order: sandbox link, program id with Explorer link and build hash, reproduce, instruction table and state diagram, English attack → test → error table, trust model and limitations, prior work, related work, jury steps, scaling path | `app/test/readme.test.ts` (8 tests, red → green) |
| 2 CI red | The app `test` script generates `public/pdf-fonts` before the tests | CI run 46131836297 red; `notices.test.ts` PDF tests green |
| 3 Scene 5 payout theft after settlement | The "claim" attempt stays open while the round is Settled and L has not claimed | `app/test/fraud-desk.test.ts`; e2e "after the settlement, stealing L's payout is still open", "…refused with WrongPayoutAccount" |
| 4 Upload → accept | Setup registers nine invoices; the tenth (`inv-09-D-to-L.xml`) is offered for upload, created by the seller's key and accepted on the debtor's desk; Open round waits for it | `app/test/setup.test.ts`; e2e "the tenth demo file is offered for upload", "€199,000 after the upload and acceptance" |
| 5 Cluster graph | Static rope graph on the cluster screen; React Flow no longer drops the ropes for a frame on every re-render | e2e "cluster screen: rope graph with ten ropes", "the ropes stay drawn on every frame" (10 of 481 frames without ropes before, 0 after) |
| 6 Fake invoice | Due 400 days after the attempt; the veto is retried and checked on chain | `app/test/fraud-desk.test.ts` |
| 8 Peppol validator | `scripts/validate-invoice-responses.sh` also validates Invoices (UBL XSD, CEN EN 16931, PEPPOL BIS Billing 3); all 10 demo files pass with no error or warning; a broken copy fails BR-CO-16 | `packages/ubl/README.md` |
| 9b "checks every cycle" | README says "every leg, budget and payout" | `app/test/readme.test.ts` |
| 9c 199,000 → 128,100 | The round screen shows "Cluster debt: invoiced → still outstanding" from the Invoice accounts | `app/test/derive.test.ts` (clusterDebt); e2e "round screen: cluster debt €199,000 invoiced → €128100 outstanding" |
| 7 Prior work | README links the Takas prototype and identifies what carried over. The upload commit is documented and remains untagged. | README "Prior work" |
| 9a Audit own RPC | Optional form field uses the chosen endpoint directly. The endpoint is kept in browser memory, and the report shows its host. | `app/test/audit-rpc.test.ts` |
| M-3 Audit transaction history | Fixed. Round and changing invoice histories are read by account. Remaining limitation: same-slot invoice ordering may still need cluster history. | `app/test/audit.test.ts` |
| Invoice confirmation | Survives the cluster refresh after the invoice is created and clears on acceptance, a new upload, or when leaving the cluster. | `app/e2e/run.mjs` regression check (requires a validator) |
| Video link, submission tag, solana-verify hash | Not done: they belong to the Sunday freeze | README "Program" says so |
