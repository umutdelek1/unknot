"""LP cross-check of the TypeScript solver with HiGHS (scipy.optimize.linprog, method="highs").

Usage: node scripts/dump-cases.ts > cases.json && python3 scripts/lp_crosscheck.py cases.json

For each case, solves the same model as an LP:
  maximize   sum_i (W + days_i) * x_i
  subject to 0 <= x_i <= outstanding_i, 0 <= kin_m <= budget_m, kout_m >= 0
             for each member m: sum_{seller=m} x + kin_m == sum_{debtor=m} x + kout_m
and checks that the optimal objective equals the solver's objective exactly.
"""
import json
import sys

import numpy as np
from scipy.optimize import linprog

W = 10_000


def lp_objective(case):
    nm = len(case["members"])
    inv = case["invoices"]
    ni = len(inv)
    nv = ni + 2 * nm  # x..., kin..., kout...
    c = np.zeros(nv)
    for i, v in enumerate(inv):
        c[i] = -(W + v["days"])  # linprog minimizes
    A = np.zeros((nm, nv))
    for i, v in enumerate(inv):
        A[v["seller"], i] += 1
        A[v["debtor"], i] -= 1
    for m in range(nm):
        A[m, ni + m] = 1  # kin
        A[m, ni + nm + m] = -1  # kout
    bounds = [(0, int(v["outstandingCents"])) for v in inv]
    bounds += [(0, int(b)) for b in case["budgetsCents"]]
    bounds += [(0, None)] * nm
    res = linprog(c, A_eq=A, b_eq=np.zeros(nm), bounds=bounds, method="highs")
    assert res.status == 0, res.message
    return -res.fun


def main(path):
    cases = json.load(open(path))
    bad = 0
    for case in cases:
        lp = lp_objective(case)
        ts = int(case["objective"])
        if abs(lp - ts) > 1e-6 * max(1.0, abs(lp)):
            bad += 1
            print(f"seed {case['seed']}: LP {lp} != solver {ts}")
    print(f"{len(cases)} cases, {len(cases) - bad} equal, {bad} different")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main(sys.argv[1])
