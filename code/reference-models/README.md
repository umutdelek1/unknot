# Reference models (analysis only, not product code)

These Python files were written before the hackathon to check the design. They are references for tests, not part of the product. Copy this folder into the repo as `reference-models/` and treat it as read-only.

| File | What it does | Needs |
| --- | --- | --- |
| `demo_expected.json` | Demo invoices and the expected x vectors, budgets and claims for Round 1 and Round 2, plus slider test vectors. Use it as the fixture for solver and program tests. | — |
| `cyclecancel.py` | Klein negative-cycle canceling on the graph with a vault node K. Prints Round 1 / Round 2 results and checks them against the LP. | numpy, scipy |
| `demo_single.py` | Demo data and the LP (HiGHS via scipy) used as the comparison. Ignore its `mincost()` function: that networkx transform was wrong and is not used. | numpy, scipy, networkx |
| `demo_seq.py` | Two sequential rounds (lexicographic LP), prints claims and remaining amounts. | numpy, scipy |
| `settle_model_fuzz.py` | Single-transaction settle model with attacks; 400 trials / 4,795 rounds, no invariant violations with all rules on. | python3 |

Expected output of `python3 cyclecancel.py`:

```
T1 cevrim iptali 33000.0 LP 33000.0 ayni x True
T2 cevrim iptali 37900.0 nakit 15400.0 LP 37900.0 ayni x True
x1 [9000.0, 0.0, 3000.0, 0.0, 3000.0, 9000.0, 0.0, 6000.0, 0.0, 3000.0]
x2 [13900.0, 1050.0, 6450.0, 9000.0, 4500.0, 3000.0, 0.0, 0.0, 0.0, 0.0]
b2 [8500.0, 1200.0, 450.0, 0.0, 6450.0] cekimler [0.0, 3100.0, 0.0, 13500.0, 0.0]
fatura sayisi T1 6 T2 6
```

Invoice order in these files is the list order (M→S1 48.000 first). On chain, settle_round takes invoices in ascending account-address order, so tests must map by (debtor, creditor, amount), not by index.
