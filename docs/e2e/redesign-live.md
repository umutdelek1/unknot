# Redesign — live sandbox verification

- URL: https://unknot-umut-28c4.vercel.app (Vercel, devnet), 29 Nov 2026
- Commit: `892ca9d` (main, merge of PR #4 "Redesign: depth, rope graph, layout stability")
- Program `EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k`, relayer `BJLHPHi8bE9PynsmerMApQPKvK4sJXzhbPd2CuQpsMEK`, `/api/sandbox/config` reports `network: devnet`, `relayerLow: false`
- Result: **PASS** (second run). The first run had 2 failed checks; neither is caused by the redesign (see below).

## The live site serves the redesign

- The page HTML contains the redesign's "Skip to content" link; `/dev/fixtures/welcome` answers 404 in production.
- The welcome preview graph, ropes and amount pills are present in the browser run (`welcome` and `cluster` checks).

## Runs

| Run | Command | Checks ok | Failed | Exit |
| --- | --- | --- | --- | --- |
| 1 | `E2E_PROXY=… E2E_BASE_URL=<url> SHOTS_DIR=… node app/e2e/run.mjs` | 206 | 2 | 1 |
| 2 (retry) | same, after fixing the stale regex of failure 1 | **208** | **0** | **0** |
| UI | `E2E_BASE_URL=<url> node --test app/e2e/ui-preferences.mjs` | 3 of 3 tests | 0 | 0 |

Two earlier starts of run 1 stopped at the welcome screen, before any cluster was created (one test timing issue, one sandbox proxy issue; both below), so they used no cluster slots. Two clusters were created in total, well under the 10 per IP per hour.

What the second run proved on devnet, all read from chain:

- setup: cluster, five members, nine invoices; the tenth is uploaded from its Peppol BIS 3 UBL compatible file and accepted by its debtor; outstanding is €199,000
- Round 1: preview and settlement close €33,000 with no cash at all; the big figure reads €33,000
- Round 2: preview and settlement close €37,900 with €15,400 of cash, in cycles that pass through the vault; cluster debt €199,000 → €128,100
- claims: S1 takes out €3,100, L €13,500, the others nothing; the vault ends at 0
- Fraud desk: the four attacks are each refused by the program (`WrongPayoutAccount`, `BudgetDeficit`, `NotYetEligible`, `DuplicateInvoice`), four REJECTED stamps, round figures unchanged after each
- Audit: round 1 and round 2, 9 of 9 rows verified, AUDITED seal; round 1 again after round 2 (rebuilt backwards) 9 of 9; by (cluster, round 2) resolves to the round 2 address
- the zip of Peppol Invoice Responses and the settlement-notice PDF (7 lines in the log); no sideways scrolling in 30 view checks at 1440x900 and 1280x800
- `ui-preferences.mjs` against the live frontend: EN/TR switch persists after reload without a URL change, reduced motion shows the settled preview graph at once, Start over supports Cancel and resets locally (its chain calls are mocked; no chain write)

## Failures in run 1 (both fixed or explained; not caused by the redesign)

1. **`waiting state: "Waiting for devnet confirmation… 0s"`.** The check expected "0s" but the note has printed "0 s" (and "0 sn" in Turkish) since the EN/TR commit `d0bb369`; at the KAPI-2 commit `5243974` it printed "0s". A stale test regex. Fixed in `app/e2e/run.mjs` (`\d+\s?s`); passes in run 2.
2. **`round 1: Solve used 7 RPC call(s)`** (limit 1). The solve itself was correct and took 363 ms. The 7 calls were three `getSignatureStatuses` (transaction confirmation polling from `app/lib/sandbox/tx.ts`, for the budget deposits just before), a screen refresh and polls that landed inside the measuring window; Solve does not issue them. PR #4 touched none of `chain`, `tx`, `round`, `setup`, `api`, `app/app/api`, `app/lib/audit`, `packages` or `programs`. It did not recur in run 2 (Round 1 and Round 2 both used 0 calls). Flaky timing over a real network; the assertion is unchanged. If it recurs, count only the calls made after the Solve click's own confirmation polling has finished.

## Notes

- Browser console errors in both runs (503, 502, 422, `net::ERR_FAILED`) come from steps that make the relay or the RPC fail on purpose (empty relayer, try again, chain unreadable); no check failed because of them. I did not map each error to its step.
- The run script needed three changes, all in `app/e2e/run.mjs`, none in app code: wait for the welcome preview total to load before asserting (it is parsed from the ten demo files, which take longer than localhost over a real network); the regex above; and an optional `E2E_PROXY` setting that sends the browser and Playwright's `route.fetch` through an HTTP proxy (needed in this sandbox, where only a proxy reaches the live site; unset = direct as before).
- Not covered: XSD/Schematron validation of the response files (the script skips it: `scripts/validate-invoice-responses.sh` setup missing); Start over after a real on-chain cluster (the UI test covers it with mocked RPC).

## Relayer cost

| | Lamports | SOL |
|---|---|---|
| Before run 1 | 5,479,595,350 | 5.4796 |
| After run 2 | 5,369,509,649 | 5.3695 |
| Two runs | 110,085,701 | 0.1101 (about 0.055 per run, as in KAPI-2) |

Screenshots (run 2, 1440x900, palette-reduced): `redesign-live/welcome`, `cluster`, `round-1-settled`, `round-2-settled`, `fraud-desk`, `audit`; `run1-devnet-relayer-empty` is from run 1.
