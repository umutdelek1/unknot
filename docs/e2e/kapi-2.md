# KAPI-2 — live sandbox run

- URL: https://unknot-umut-28c4.vercel.app (Vercel, devnet), 28 Nov 2026, ~12:22 UTC
- Method: `E2E_BASE_URL=<url> SHOTS_DIR=docs/e2e node app/e2e/run.mjs` (Playwright, 1440x900, no code changed)
- Access: `curl -sI` on `/` and `/api/sandbox/config` both returned HTTP/2 200, no Vercel login.
- Program `EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k`, relayer `BJLHPHi8bE9PynsmerMApQPKvK4sJXzhbPd2CuQpsMEK`
- Result of the script: **FAILED on 1 check out of ~110** (step 1 below). Everything else passed.
- Total time: **151 s** (start to last check).

## Steps

| # | Step | Expected | Seen | Status | Screenshot | Explorer |
|---|------|----------|------|--------|-----------|----------|
| 1 | Create new cluster | 16 setup steps done, outstanding €199,000, 5 accounts | 16/16 shown done, but the first read was **€157,500 / 5 invoices**; 14 s later €199,000 / 10 invoices | **PARTIAL** (script check failed; final state correct) | cluster-setup.png, cluster-1440x900.png | cluster `wu7V…9Ti3` (full address not logged) |
| 2 | Open round 1 | enabled after eligibility countdown | enabled after ~14 s countdown | pass | cluster.png | – |
| 3 | Round 1 Solve | €33,000, 6 invoices, no cash | €33,000, 6 invoices | pass | round-preview.png | – |
| 4 | Round 1 Settle | €33,000, "no cash at all", 10 ropes, 2 closed | as expected; slider vectors (0–50 %) match reference | pass | round-settled.png, round-1-settled-1440x900.png, round-1-slider-1440x900.png | not captured |
| 5 | Round 1 claims (5) | all claimed | all claimed | pass | round-claimed.png | not captured |
| 6 | Round 1 Audit | 9/9 rows verified, AUDITED seal | 9/9, seal shown (again after round 2) | pass | audit-round-1-1440x900.png, audit-round-1.png | – |
| 7 | Round 2 budgets | 8500, 1200, 450, 0, 6450 = €16,600; over-cap disables action | as expected | pass | round-2-budgets-1440x900.png | – |
| 8 | Round 2 fund + open | 5 deposits, €16,600 | as expected | pass | round-2-funding.png | not captured |
| 9 | Round 2 Solve | €37,900, €15,400 cash, 6 invoices | as expected | pass | round-2-preview.png | – |
| 10 | Fraud desk, 4 attacks | WrongPayoutAccount, BudgetDeficit, NotYetEligible, DuplicateInvoice; REJECTED stamp, tx on chain, numbers unchanged after each | all four refused with the named error; figures unchanged after each and after all four; simulate-only mode writes no tx | pass | fraud-desk-1440x900.png, fraud-desk.png | each row carries a `/tx/` link (verified by the script, hrefs not saved) |
| 11 | Honest Settle | €37,900, "closed with €15,400 of cash" | as expected; 5 ropes closed, €128,100 outstanding | pass | round-2-settled-1440x900.png | not captured |
| 12 | Claims: S1 €3,100, L €13,500, rest €0; vault 0 | as expected | takes €0, €3,100, €0, €13,500, €0; vault balance 0 | pass | round-2-claimed.png | – |
| 13 | Round 2 Audit | 9/9, AUDITED | 9/9, also by (cluster, round 2) form | pass | audit-1440x900.png, audit.png | round `HSsCoWbGq8sK7R65rq4wmRde6XUcMZJVfiRoZ9XcByBn` |
| 14 | Member's Peppol zip and PDF | download | **Not tested: the feature does not exist in the app.** No zip/PDF code or route in `app/`; SPEC lists them as Could/Should (SPEC L16, L175, L184). | **NOT IMPLEMENTED** | – | – |
| 15 | Chain unreadable (extra) | numbers turn into "—", audit grey | as expected | pass | – | – |

Explorer links: the script verifies that each attack row has one, but does not log the hrefs, and I did not re-run to avoid a second cluster. Open the Fraud desk of the cluster above to get them.

## Step 1 finding

The setup panel reported "16 of 16 steps done" while only 5 of 10 invoices were readable on chain (€157,500). The first screenshot (cluster-setup.png) captured that transient. By cluster-1440x900.png (~14 s later) the page showed €199,000 across 10 invoices. A juror who looks right after the setup finishes can see a wrong total for a few seconds. Cause not investigated (code was off limits).

## Timing (devnet confirmation)

Almost all steps took 1–9 s. The slow ones:

| Step | Time |
|------|------|
| Eligibility countdown before Open round (designed) | ~14 s |
| Round 1: Solve to preview shown | ~28 s |
| Round 2: Solve to preview shown | ~28 s |
| Cluster setup (16 steps) | ~9 s |

The two Solve waits dominate (56 s of 151 s). I did not measure whether this is devnet confirmation or the solver call.

## Relayer cost

| | Lamports | SOL |
|---|---|---|
| Before | 5,896,421,980 | 5.896421980 |
| After | 5,841,389,130 | 5.841389130 |
| **One run** | **55,032,850** | **0.05503285** |

About 107 runs would drain the relayer at this rate. This includes the extra simulated/recorded attack transactions and the token faucet and rent for a new cluster.
