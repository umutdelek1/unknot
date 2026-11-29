# Unknot: submission

**Project:** Unknot

**One-liner:** Nets debtor-accepted Peppol invoices across a supply chain with the least cash; a Solana program enforces every leg.

## Description

Companies in a supply chain owe each other at the same time, and each invoice waits for its own cash, although much of
that debt runs in loops. Three firms where A owes B €100, B owes C €100 and C owes A €100 move €300 when they pay one by
one; set off together, nothing moves.

Unknot reads invoices from Peppol BIS 3 UBL compatible files. Only invoices the debtor has accepted on-chain, and that
are past an eligibility delay, enter a round. Each member may deposit a cash budget in tEURC into a round vault. A
deterministic solver (negative-cycle canceling with the vault as an extra node) finds the set-off that closes the most
debt with the least cash. A Solana program written in Anchor then checks every leg (eligible, due, within the
outstanding amount, whole cents, right debtor and seller), every member's budget and the sum of nets before any token
moves, and settles the round atomically in one transaction. Each member claims its payout to an address fixed at
registration.

Anyone can audit a round without a wallet: the audit page reads the Round, MemberRound and Invoice accounts and the
`RoundSettled` and `Claimed` events from devnet, checks that nets sum to zero, that every payout is budget plus net and
not negative, and re-runs the solver in the browser.

The demo is a simulation on a test token with five fictional Belgian companies and ten invoices (€199,000):
Round 1 closes €33,000 with no cash; Round 2 closes €37,900 more with €15,400 of cash. A Fraud desk lets the visitor try
four attacks, each refused by the program by its error name. A settlement notice (PDF) and Peppol BIS Invoice Response
files are produced for every closed invoice.

## What is on-chain

- **Program** `EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k` (devnet, Anchor 1.2.2), IDL published on-chain.
- **Accounts:** Cluster (operator, mint, token program, eligibility delay), Member (VAT hash, payout owner, ops key),
  Invoice (amount, outstanding, due date, acceptance time, status), Round (solver, deadlines, state), MemberRound
  (budget, net, claimed). Invoice and Round accounts are never closed.
- **Money:** a round vault (token account owned by the Round PDA) holds the budgets; `settle_round` records each
  member's net, `claim` pays budget + net with `transfer_checked`.
- **Events:** `RoundSettled` and `Claimed`, which the audit page reads back.
- **Checks:** 18 attacks of the threat model each have one directed LiteSVM test ([`attack-matrix.md`](attack-matrix.md)).

## How to try it

Sandbox (devnet, no wallet needed): https://unknot-umut-28c4.vercel.app

Every key lives in the browser and only signs; a server-side relayer pays fees and rent.

1. **Create new cluster:** five companies and nine invoices are registered on-chain, each transaction linked to Explorer.
2. **Upload the tenth invoice** ("Use inv-09-D-to-L.xml"), **Create invoice**, then **Accept invoice** in the debtor's
   desk. The cluster holds €199,000; **Open round** unlocks after a 15 s countdown.
3. **Round 1:** **Solve**, then **Settle in one transaction**: €33,000 closes with no cash.
4. **Round 2:** each member deposits 10 % of what it still owes (€16,600). In the **Fraud desk**, try the four
   attacks: `BudgetDeficit`, `NotYetEligible`, `DuplicateInvoice`, `WrongPayoutAccount`.
5. **Settle:** €37,900 closes with €15,400 of cash; **Claim for all members**; download a settlement notice.
6. **Audit this round:** every check of the round read from devnet, each row linked to Explorer.

Backup if devnet is down: `pnpm e2e:local` runs the same flow against a local validator ([`REPRODUCE.md`](REPRODUCE.md)).

## Links

- **Repository:** https://github.com/umutdelek1/unknot (tag `submission-v1`)
- **Video:** https://www.youtube.com/watch?v=J36frFCqOT4
- **Program id:** [`EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k`](https://explorer.solana.com/address/EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k?cluster=devnet) (devnet).
  The bytes in its ProgramData account hash to the sha256 of the local build,
  `399eefdafaee5c3a5b6852266b3cf4fb74143c2d1835ae88c6f601a3749030be` (checked 2026-11-29, [`devnet-run.md`](devnet-run.md)).
- **Live run evidence:** [`e2e/redesign-live.md`](e2e/redesign-live.md), 208 checks passed with 0 failures on devnet.

## Partner tracks

### Best App Overall on Solana

The whole product runs on a Solana program: invoice registration, debtor acceptance, rounds, budgets, settlement and
payouts. A round of up to six invoices and five members settles atomically in one transaction, and the audit page
re-checks it from public chain data with no wallet. Core instruction:
[`programs/unknot/src/instructions/settle_round.rs`](../programs/unknot/src/instructions/settle_round.rs).

### Best DeFi App on Solana

Unknot is a clearing and settlement layer for trade credit in a euro-denominated token (tEURC in the demo; a run with
devnet EURC is in [`devnet-eurc-run.md`](devnet-eurc-run.md)). Budgets sit in a vault owned by the Round PDA; `claim`
checks the destination is the member's fixed payout ATA before anything else and pays budget + net with
`transfer_checked`, so no party, including the solver and the operator, can redirect funds:
[`programs/unknot/src/instructions/claim.rs`](../programs/unknot/src/instructions/claim.rs).

## Prior work

The team's earlier Monad prototype, [Takas](https://github.com/umutdelek1/takas) (`umutdelek1/takas`, Solidity), gave
only the idea of finding debt cycles. No code was carried over. The Anchor program, the solver with the vault node, the
UBL parser, the client, the web app, the relayer and the audit page were built during this hackathon.

## Known limitations

- The operator is trusted for identity and membership; it cannot move money, change an invoice or a payout owner, or
  undo a round.
- No privacy: the debt graph and every amount are public on-chain.
- Legal effect needs a multilateral set-off agreement under one law; the prototype makes no claim of legal effect.
- The upgrade authority is a team key during the hackathon; in production it would be a multisig or the program would
  be frozen.
- The solver chooses which creditor receives cash among valid settlements; the chain checks validity, not optimality.
  The audit page re-runs the deterministic solver.
- One transaction settles at most 6 invoices and 5 member accounts; larger rounds need the multi-batch design, which is
  not part of this build.
- Invoice numbers are normalised in the client; the defence against a re-registered invoice is the debtor's acceptance.
- The `solana-verify` Docker build was not run in the submission environment; the check was a direct hash of the
  on-chain bytes ([`REPRODUCE.md`](REPRODUCE.md#deployed-program-and-verifiable-build)).
- All figures are a simulation on a test token.
