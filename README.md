# Unknot

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/unknot-lockup-reversed.svg"><img src="docs/brand/unknot-lockup.svg" alt="Unknot" width="300"></picture>

[![CI](https://github.com/umutdelek1/unknot/actions/workflows/ci.yml/badge.svg)](https://github.com/umutdelek1/unknot/actions/workflows/ci.yml)

Unknot settles debtor-accepted supply-chain invoices against each other with the least cash, and a Solana (Anchor)
program enforces every leg, budget and payout of the result; anyone can audit a round from chain data.

- **Sandbox (devnet, no wallet needed):** https://unknotapp.tech (also available at https://unknot-umut-28c4.vercel.app)
- **Video:** https://www.youtube.com/watch?v=J36frFCqOT4
- All demo figures are a simulation on a test token (tEURC). Invoices are read from Peppol BIS 3 UBL compatible files;
  the 10 demo files pass the EN 16931 and Peppol BIS Billing 3 validation rules ([`packages/ubl/README.md`](packages/ubl/README.md)).
- Spec: [`docs/SPEC.md`](docs/SPEC.md) (Turkish). Design: [`docs/DESIGN.md`](docs/DESIGN.md). Plan: [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md).

![Unknot cluster screen: €199,000 outstanding across 10 demo invoices, drawn as a rope graph between five companies](docs/screenshots/hero-1440x900.png)

## Unknot in 30 seconds

Three firms: A owes B €100, B owes C €100, C owes A €100. Settled one by one, €300 moves; set off together, nothing does.

- **Problem.** Companies in a supply chain owe each other at the same time. Each invoice waits for its own cash,
  although much of that debt runs in loops and could cancel out.
- **What it does.** Debtors accept their invoices; Unknot finds the set-off that closes the most debt with the least
  cash, and a Solana program settles it and pays out what each member is owed.
- **Why now.** Since 1 January 2026 Belgium requires structured Peppol e-invoices between VAT-registered companies
  ([European Commission, eInvoicing in Belgium](https://ec.europa.eu/digital-building-blocks/sites/display/DIGITAL/eInvoicing%2Bin%2BBelgium)),
  so the invoice data a set-off needs is already structured.
- **Why Solana.** The program checks every leg, budget and payout before any token moves, a round settles atomically
  in one transaction, and anyone can re-check a round from public chain data, with no wallet.
- **The demo (simulation, test token):** €199,000 of invoices → €70,900 closed with €15,400 of cash
  (Round 1: €33,000 with no cash). Source: [`reference-models/demo_expected.json`](reference-models/demo_expected.json).

![Round 1 settling: green ink runs around each loop of debt and the ropes thin](docs/screenshots/settle-round-1.gif)

## Try it

Open the sandbox. Every key lives in your browser and only signs; a server-side relayer pays all fees and rent.
The interface defaults to English. Use the EN | TR control in the masthead to switch to Turkish.
Refresh keeps your cluster because state lives on-chain; use "Start over" for a fresh demo.
Each IP can create up to 10 clusters per hour.

1. **Create new cluster.** Five fictional Belgian companies and nine of the ten demo invoices are registered on-chain
   (15 transactions, each with an Explorer link).
2. **Upload the tenth invoice.** "Use inv-09-D-to-L.xml" (or drop the XML) → the slip shows seller, debtor, amount and
   due date → **Create invoice**. In the debtor's desk the amount, due date and the seller's name are read from chain →
   **Accept invoice**. The cluster now holds €199,000; **Open round** unlocks after the 15 s eligibility countdown.
3. **Round 1** (no budgets): **Solve**, then **Settle in one transaction**. €33,000 closes with no cash at all; the rope
   graph lights the cycles one after another.
4. **Round 2**: each member brings 10 % of what it still owes (€16,600 in total) → funding window. Once it closes, the
   **Fraud desk** opens: settle over budget → `BudgetDeficit`; sneak in an invoice accepted after the round opened →
   `NotYetEligible`; register the same invoice number twice → `DuplicateInvoice`; steal another member's payout →
   `WrongPayoutAccount`. Each attempt is simulated, optionally recorded on-chain, and the round's figures stay the same.
5. **Settle**: €37,900 more closes with €15,400 of cash (cluster debt €199,000 → €128,100). Try once more to take L's
   €13,500 → `WrongPayoutAccount`; then **Claim for all members** (S1 takes €3,100, L €13,500, the vault ends at 0).
   The liquidity slider (marked "Simulation") shows how more cash closes more debt. Each member can download its
   settlement notice (PDF) and one UBL ApplicationResponse per closed invoice (Peppol BIS Invoice Response format).
6. **Audit this round** (`/audit`, no wallet): Round, MemberRound and Invoice accounts plus the `RoundSettled` and
   `Claimed` events are read from devnet; Σnet = 0, every payout = budget + net ≥ 0, every x ≤ the outstanding amount
   before the round, the closed total, and the solver re-run in the browser are checked, each row linked to Explorer.

Backup if devnet or the RPC is down: the same flow on a local validator with `pnpm e2e:local` (below).

## Program

- **Program id:** [`EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k`](https://explorer.solana.com/address/EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k?cluster=devnet) (devnet). The IDL is on-chain (Program Metadata), so Explorer decodes the instructions.
- **Local build:** `anchor build` with Anchor 1.2.2, Solana 4.1.2 and Rust 1.89.0 (`rust-toolchain.toml`) gives
  `target/deploy/unknot.so` with sha256: `399eefdafaee5c3a5b6852266b3cf4fb74143c2d1835ae88c6f601a3749030be`, the same bytes as the on-chain ProgramData
  account (checked 2026-11-28, [`docs/devnet-run.md`](docs/devnet-run.md)).
- **Submission tag:** `submission-v1`. On 2026-11-29 the program bytes read from the devnet ProgramData account over
  public RPC hashed to the same sha256 as the local build above ([method](docs/devnet-run.md#submission-check-of-the-deployed-program-2026-11-29)).
  The `solana-verify` Docker build was not run in the submission environment ([`docs/REPRODUCE.md`](docs/REPRODUCE.md#deployed-program-and-verifiable-build)).
  The program is not redeployed after the tag.
- **Upgrade authority:** a separate key held by the team, not the server's deploy key ([`docs/deploy.md`](docs/deploy.md)).
- Devnet runs: tEURC ([`docs/devnet-run.md`](docs/devnet-run.md)) and real devnet EURC ([`docs/devnet-eurc-run.md`](docs/devnet-eurc-run.md)).
- Live sandbox evidence: latest run [`docs/e2e/redesign-live.md`](docs/e2e/redesign-live.md), 208 checks passed with 0 failures;
  earlier [devnet end-to-end run](docs/e2e/kapi-2.md), 188 checks passed with 0 failures.

## Reproduce in three commands

```bash
pnpm install --frozen-lockfile && anchor build --ignore-keys
pnpm -r typecheck && pnpm -r test && cargo test -p unknot && node scripts/attack-matrix.ts --check
pnpm e2e:local
```

Install and build; every test (program, solver against the reference vectors, parser, app) and the attack-matrix check;
then the whole sandbox flow in a real browser against a local validator. Versions and options:
[`docs/REPRODUCE.md`](docs/REPRODUCE.md). CI runs the same on every push (`.github/workflows/ci.yml`).

## Instructions

`(+ payer)`: the relayer pays rent and fees and signs nothing else. All arithmetic is checked; amounts are 6-decimal
u64 and every invoice amount and x is a whole cent.

| Instruction | Signers | Accounts | Checks and effect |
| --- | --- | --- | --- |
| `init_cluster` | operator (+ payer) | cluster, mint, token program | SPL Token, or Token-2022 without extensions; eligibility delay ≥ 15 s. Mint and token program are fixed for the cluster |
| `add_member` | operator + member admin (+ payer) | cluster, member | One member per VAT hash; payout owner fixed |
| `create_invoice` | seller's ops key (+ payer) | cluster, seller, debtor, invoice | Both members active in this cluster; seller ≠ debtor; amount > 0. Invoice: Created, outstanding = amount |
| `accept_invoice` | debtor's ops key | debtor, invoice | Created → Accepted, accepted_at = now |
| `veto_invoice` | debtor's admin | debtor, invoice, cluster | Accepted and inside the eligibility delay → Vetoed |
| `open_round` | operator (+ payer) | cluster, round, vault ATA | No active round; windows ≥ min window. round_id = ++round_counter, cutoff = now, solver fixed; vault created idempotently, owner and mint checked |
| `deposit_budget` | member's ops key (+ payer) | round, member, member_round, vault, source | Funding and before the funding deadline; amount 0 moves nothing; otherwise `transfer_checked`, budget = vault increase |
| `settle_round` | the round's solver | cluster, round; remaining: MemberRounds, then ≤ 6 invoices | Funding, funding deadline ≤ now < settle deadline. Each account checked by hand (owner, discriminator, back-reference, writable, strictly ascending). Each leg: eligible, due, 0 < x ≤ outstanding, cent multiple, debtor/seller match. Every member net + Δ ≥ −budget, ΣΔ = 0 → Settled, `RoundSettled` event |
| `claim` | anyone (+ payer) | destination, member, round, member_round, vault | Destination == ATA(payout owner) checked before anything else; Settled or Aborted; once. budget + net (Settled) or budget (Aborted); 0 creates no account; `Claimed` event |
| `abort_round` | operator (any time) or anyone after the settle deadline | cluster, round | Funding only → Aborted |
| `reduce_invoice` | seller's ops key | seller, invoice, cluster | No active round; 0 < amount ≤ outstanding |
| `set_ops_key` | member's admin | member | Replaces a stolen ops key |

Invoice and Round accounts are never closed. A round has three states, two of them final:

```mermaid
stateDiagram-v2
    [*] --> Funding: open_round
    Funding --> Settled: settle_round (solver, funding deadline ≤ now < settle deadline)
    Funding --> Aborted: abort_round (operator any time, anyone after the settle deadline)
    Settled --> [*]: claim (each member once)
    Aborted --> [*]: claim (budget back)
```

## Attack → test → error

One directed LiteSVM test per attack of the SPEC matrix (`programs/unknot/tests/`). Every rejected transaction is
checked by error code and name, and every account is compared byte for byte before and after. Generated table with
results: [`docs/attack-matrix.md`](docs/attack-matrix.md) (`node scripts/attack-matrix.ts --check` in CI).

| # | Attack | Test | Error |
| --- | --- | --- | --- |
| 1 | Take another member's payout | `tests/attacks.rs::test_claim_redirect_rejected` | `WrongPayoutAccount` |
| 2 | Claim twice | `tests/attacks.rs::test_double_claim_rejected` | `AlreadyClaimed` |
| 3 | Settle over budget | `tests/attacks.rs::test_overbudget_settle_rejected` | `BudgetDeficit` |
| 4 | Same invoice or member account twice in one settle | `tests/attacks.rs::test_duplicate_invoice_rejected`, `tests/attacks.rs::test_duplicate_member_rejected` | `AccountsNotSorted` |
| 5 | MemberRound of an older round | `tests/attacks.rs::test_old_member_round_rejected` | `WrongRound` |
| 6 | Invoice of another cluster | `tests/attacks.rs::test_cross_cluster_invoice_rejected` | `WrongCluster` |
| 7 | Abort a settled, partly claimed round | `tests/attacks.rs::test_abort_settled_rejected` | `WrongPhase` |
| 8 | x above the outstanding amount | `tests/attacks.rs::test_exceeds_outstanding_rejected` | `ExceedsOutstanding` |
| 9 | Vault ATA created in advance to lock the round | `tests/attacks.rs::test_precreated_vault_ok` | adopted; wrong owner or mint → `BadVault` |
| 10 | Fake debt from a stolen ops key | `tests/attacks.rs::test_not_yet_eligible`, `tests/attacks.rs::test_stolen_ops_key_rotated` | `NotYetEligible`; veto after the delay → `DeadlinePassed`; rotated key → `Unauthorized` |
| 11 | Invoice not yet due | `tests/attacks.rs::test_not_due` | `NotDue` |
| 12 | Same invoice number registered twice | `tests/attacks.rs::test_duplicate_invoice_number` | System "already in use", shown as `DuplicateInvoice` |
| 13 | Squat another seller's invoice address | `tests/attacks.rs::test_invoice_squat_rejected` | `Unauthorized`, `ConstraintSeeds` |
| 14 | Invoice to oneself | `tests/attacks.rs::test_self_invoice_rejected` | `SelfInvoice` |
| 15 | Settle by anyone but the solver | `tests/attacks.rs::test_nonsolver_settle_rejected` | `NotSolver` |
| 16 | Fake mint, vault or token program | `tests/attacks.rs::test_wrong_mint_rejected`, `tests/attacks.rs::test_fake_token_program_rejected` | `UnsupportedMint`, `BadVault`, `InvalidTokenProgram` |
| 17 | x that is not a whole cent | `tests/attacks.rs::test_sub_cent_rejected` | `NotCentMultiple` |
| 18 | Reduce an invoice during a round | `tests/attacks.rs::test_reduce_then_settle_fails_cleanly` | `RoundAlreadyActive`, `ExceedsOutstanding` |

## Trust model and limitations

The program guards the money and the debt records. What it does not cover, stated plainly:

- **The operator is trusted** for identity and membership: it registers members (with each member admin's signature)
  and could register a fake company. It cannot move money, change an invoice, change a payout owner or undo a round.
- **No privacy:** the debt graph and every amount are public on-chain. Encrypted amounts are roadmap only.
- **Legal settlement needs a contract:** a multilateral set-off agreement under one law (in Belgium, article 14 of the
  2004 law is a candidate shield, pending a lawyer's opinion). The prototype makes no claim of legal effect.
- **Upgrade authority** is held by the team during the hackathon (a separate key from the server's); in production it
  would be a multisig or the program would be frozen.
- IDL metadata authority may still be the deployer key; the program upgrade authority is a separate key.
- The solver chooses, among valid settlements, which creditor receives cash; the chain checks validity, not optimality.
  The solver is deterministic and the audit page re-runs it.
- Invoice numbers are normalised in the client, so the same invoice written differently could be registered again; the
  defence is the debtor's acceptance. Fees and rent are paid by a server-side relayer in the demo.

## Prior work

The repository begins with one upload commit, `4ad0a1b` (27 Nov 2026, 09:41 UTC): the spec, the design, the
TypeScript solver (`packages/solver`) and the Python reference models. Carried over from the team's earlier Monad
prototype, [Takas](https://github.com/umutdelek1/takas) (Solidity, last commit
[`0b49330`](https://github.com/umutdelek1/takas/commit/0b49330), 24 Oct 2026): the idea of finding debt cycles.
No code was carried over. New in this hackathon: the Anchor program, the TypeScript solver
with the vault node, the Peppol BIS 3 UBL parser, the Codama client, the web app, the relayer and the audit page.
Concept sources: Fleischman–Dini (Sardex data, [Fleischman, Dini, Littera 2020](https://www.mdpi.com/1911-8074/13/12/295))
and the MTCS work of Cycles ([whitepaper](https://arxiv.org/abs/2507.22309)).

## Related work

- **AJPES** (Slovenia): mandatory multilateral set-off run at least monthly by the state agency AJPES under the Prevention of Late Payments Act ([2025 reports](https://www.ajpes.si/Doc/Bonitete/Pobot/Pobot-obvezni-Porocila_2025.pdf)).
- **Cycles / Cycles Pay:** multilateral clearing whose correctness rests on TEEs and zero-knowledge proofs; Cycles Pay
  runs with USDC on Arc ([Arc blog](https://community.arc.io/home/blogs/arc-cycles-multilateral-clearing-and-settlement-on-arc-2026-07-17)). Unknot is Solana-native, in euro (EURC), built around Peppol invoices, and checked by the chain alone.
- **NetWrap** ([Aronoff 2026](https://danielaronoff.github.io/assets/cv/linked/NetWrap_Paper.pdf)).

## Scaling path

A round settles at most 6 invoices and 5 member accounts in one transaction. Larger rounds need the multi-batch
version: the solver commits to a digest of its solution, batches arrive under a chained digest, invoices are updated
through a pending set-off field and a finalize instruction. That design was tested in the reference model (1,233
rounds, no violated invariant) and is not part of this build.

## Layout

`programs/unknot` (Anchor program), `packages/solver`, `packages/ubl`, `packages/client` (Codama), `app` (Next.js and
API routes), `scripts`, `reference-models` (Python models and expected vectors). Deploying the devnet sandbox:
[`docs/deploy.md`](docs/deploy.md).

## License

MIT

## Contributors

- **Umut Delek** · [GitHub](https://github.com/umutdelek1) · [Email](mailto:umutdlk33@gmail.com)
- **Uğur Coşkun** · [GitHub](https://github.com/ugurrcoskun) · [Email](mailto:ugurcoskun0804@gmail.com)
- **Berat Varlık** · [GitHub](https://github.com/0xvarlik) · [Email](mailto:beratvarlikk@gmail.com)
- **Batuhan Efe** · [GitHub](https://github.com/batef4380) · [Email](mailto:Batef4380@gmail.com)
