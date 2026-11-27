# @unknot/solver

Deterministic multilateral set-off solver for Unknot. Same code in Node and the browser, no dependencies.

**Model.** Each invoice is an edge debtor → seller with capacity = outstanding and cost −(W + days overdue) per cent, W = 10,000. A vault node K has an edge K → member with capacity = budget and an unbounded edge member → K, both cost 0. Every circulation is a valid set-off; the solver finds a minimum-cost circulation with Klein's negative-cycle canceling (Bellman-Ford on the residual graph). W makes one extra closed cent worth more than any age difference, so one objective closes the most debt and prefers older invoices. All amounts are integers in cents, so Σnet = 0 and net ≥ −budget hold exactly.

**Determinism.** Members and invoices are processed in ascending order of their address bytes (the order `settle_round` requires for `remaining_accounts`), so equal-objective ties always resolve the same way.

```ts
import { solve, toSettleArgs } from "@unknot/solver";

const result = solve({ members, invoices, budgets }); // amounts: bigint, 6-decimal base units
const args = toSettleArgs(result, invoices, (member) => memberRoundAddress(member));
// args.memberRounds, args.invoices -> remaining_accounts; args.legs -> instruction data
```

The caller passes only eligible invoices (Accepted, past the eligibility delay, due at cutoff, both parties with a MemberRound). One transaction carries at most 6 invoices: by default a larger optimum throws `TooManyInvoicesError`; `limitMode: "oldest-first"` keeps the 6 most overdue invoices of that optimum and solves again.

## Tests

```bash
pnpm test            # node --test: demo rounds, slider vectors, 500 random cases, limits
pnpm typecheck
pnpm lp-crosscheck   # needs python3 + scipy: compares the objective with HiGHS on the 500 cases
```

- **Demo rounds** (`reference-models/demo_expected.json`): Round 1 closes €33,000 with no cash; Round 2 closes €37,900 using €15,400; claims S1 €3,100 and L €13,500. Checked under five different address assignments.
- **Slider vectors**: single round from scratch at 0–50 % budgets (simulation; no 6-invoice limit).
- **Property tests**: Σnet = 0, net ≥ −budget, 0 < x ≤ outstanding, cent multiples, sorted output, order independence, and an independent optimality certificate (Floyd-Warshall finds no negative cycle in the residual graph).
