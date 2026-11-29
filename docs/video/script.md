# Unknot — demo video script

Final cut: **2:44.4** (1920x1080, 30 fps, H.264 + AAC), file [`unknot-demo.mp4`](unknot-demo.mp4), subtitles
[`unknot-demo.srt`](unknot-demo.srt). Narration: 340 words, English neural TTS (Microsoft Edge voice
`en-US-AndrewMultilingualNeural`, played 3 % faster with pitch kept), loudness -16 LUFS, no music. A plain text copy
for a human re-record is in [`narration.txt`](narration.txt).

Every product shot is the live sandbox (https://unknot-umut-28c4.vercel.app) on Solana devnet, recorded on 29 Nov 2026
with Playwright at 1920x1080 (device scale factor 1, English, reduced motion off). Devnet confirmation waits are cut;
the settle animations play at about 1x. All figures are a simulation on a test token (tEURC) and are read from chain.

| Segment | Time | On-screen action | Narration |
| --- | --- | --- | --- |
| Title card | 0:00.0–0:03.0 | Logo, "Unknot — untie supply-chain debt", "Solana devnet demo". | — |
| Hook | 0:03.0–0:17.0 | Animated card: seals A, B, C; a €100 rope from each to the next; debt counter €300; green ink runs round the loop, the ropes turn to dashed traces, counter €0, "Cash moved: €0". | Three friends. A owes B €100. B owes C €100. C owes A €100. That is €300 of debt. Cash needed to settle it: zero. Each debt cancels the next. |
| The problem | 0:17.0–0:30.3 | Live sandbox welcome page: the five-company preview graph (€199,000 preview) and the three steps; slow push-in. | Supply chains are full of these loops. A manufacturer, its suppliers, a logistics firm and a distributor all owe each other at once. Yet every invoice still waits for its own bank transfer. |
| Why now | 0:30.3–0:51.3 | Card "Why now": Belgium (Peppol e-invoices between companies required since 1 January 2026) and Slovenia (AJPES, mandatory multilateral set-off every month), revealed with the narration. | Two things make this solvable now. Since January 2026, Belgium has required Peppol e-invoices between companies, so the debt data is structured. And in Slovenia, the state agency AJPES runs a mandatory multilateral set-off every month. The method works at national scale. |
| Live demo: cluster and upload | 0:51.3–1:12.7 | Setup progress (15 devnet transactions, wait cut); Use inv-09-D-to-L.xml → slip → Create invoice → debtor's desk → Accept invoice; the big figure reads €199,000. | This is the live sandbox on Solana devnet. One click creates a cluster: five companies and nine invoices, registered on chain. We upload the tenth invoice as a Peppol UBL file. The debtor sees the amount read from chain, and accepts it. The cluster now holds €199,000 of debt. |
| Round 1: no cash | 1:12.7–1:31.6 | Open round → Solve → Settle in one transaction; the rope graph settles cycle by cycle, SETTLED stamps, the figure counts to €33,000; the settlement transaction opens on SolanaFM (devnet). Caption: €33,000 closed · €0 cash. | Round one. No member puts in any cash. The solver finds the loops, and the program settles them in one transaction. €33,000 closed. Zero cash. Here is that transaction on a Solana explorer: every leg checked by the program, all or nothing. |
| Round 2: with cash | 1:31.6–1:56.6 | Next-round budgets (10 % of what each still owes, €16,600) → Fund wallets and open round → Settle in one transaction; ropes thin through the vault; €37,900 closed with €15,400 of cash; cluster debt €199,000 → €128,100. Captions for both. | Round two. Each member brings ten percent of what it still owes: €16,600, into a vault the program controls. One transaction closes €37,900 more, with €15,400 of cash. The cluster's debt falls from €199,000 to €128,100. |
| Fraud desk | 1:56.6–2:11.4 | Fraud desk: Steal another member's payout → REJECTED stamp, WrongPayoutAccount, figures unchanged; then Claim for all members (S1 €3,100, L €13,500). Caption: Rejected · no balances changed. | Now, the fraud desk. Someone tries to send company L's payout to their own account. The program rejects it: WrongPayoutAccount. No balances changed. Then each member claims its exact share, and the vault ends at zero. |
| Why Solana, why trust it | 2:11.4–2:38.4 | Audit page (no wallet): round address typed, the "Use my own RPC (optional)" field shown → Audit this round → nine rows VERIFIED, AUDITED seal. Captions: 9/9 checks verified; 18 attacks, 18 directed tests · 208 live checks, 0 failed. | Why Solana? A whole round settles atomically, in one transaction, and every account is public. So anyone can audit it, with no wallet, even through their own RPC. The page reads the accounts and events, and re-runs the solver in the browser. Nine of nine checks: verified. Behind that: a directed test for each of 18 attacks, and 208 live end-to-end checks with zero failures. |
| Close | 2:38.4–2:44.4 | End card: logo, The solver proposes, the chain decides., github.com/umutdelek1/unknot, sandbox URL, program id. | Unknot. The solver proposes; the chain decides. |

## Figures, checked

| Figure on screen / in the narration | `reference-models/demo_expected.json` | Live run (29 Nov 2026) |
| --- | --- | --- |
| €199,000 of invoices (10 invoices) | sum of `invoices[].amount_eur` = 199,000 | cluster figure after the 10th invoice is accepted: €199,000 |
| Round 1: €33,000 closed, €0 cash | `round1.closed_eur` 33,000, `cash_used_eur` 0 | big figure "€33,000", caption "closed with no cash at all." |
| Round 2 budgets: 10 %, €16,600 | `round2.vault_in_eur` 16,600 | next-round total 16,600,000,000 units |
| Round 2: €37,900 closed, €15,400 cash | `round2.closed_eur` 37,900, `cash_used_eur` 15,400 | "€37,900", "closed with €15,400 of cash." |
| Debt €199,000 → €128,100 | 199,000 − `total_closed_eur` 70,900 | "Cluster debt: €199,000 invoiced → €128,100 still outstanding." |
| Payouts: S1 €3,100, L €13,500, vault ends at 0 | `round2.claims_eur` | budgets table after "Claim for all members" |
| Steal L's payout → `WrongPayoutAccount`, nothing changed | SPEC attack #1 | Fraud desk: REJECTED, `WrongPayoutAccount`, "No balances changed." |
| Audit: 9/9 checks verified | — | `/audit`, all nine rows verified, AUDITED seal (round 2) |
| 18 attacks, a directed test each | README "Attack → test → error" (18 rows) | — |
| 208 live end-to-end checks, 0 failed | [`docs/e2e/redesign-live.md`](../e2e/redesign-live.md) run 2 | — |

Why-now facts: Belgium requires structured e-invoices (Peppol by default) between companies from 1 January 2026;
AJPES (Slovenia) runs the mandatory multilateral set-off monthly (README "Related work").

## Notes on the recording

- The settlement transaction is shown on SolanaFM (devnet): explorer.solana.com and Solscan answer automated browsers
  with a bot check, so the narration says "a Solana explorer".
- The audit page offers "Use my own RPC (optional)"; it is shown, and the audit itself runs on the sandbox RPC. A trial
  with the public devnet endpoint could not read every account (the page then keeps those lines grey, as designed).
- The audit scene is a separate read-only recording of the same round 2.
- Banned words (SPEC and CLAUDE.md) are not used in the narration, captions or cards.
