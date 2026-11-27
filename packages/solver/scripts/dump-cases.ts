// Prints the 500 property-test cases plus the solver's objective as JSON,
// for scripts/lp_crosscheck.py (LP comparison with HiGHS, docs/SPEC.md "Çözücü").
import { CENT, solve } from "../src/index.ts";
import { randomCase } from "../test/helpers.ts";

const cases = [];
for (let seed = 1; seed <= 500; seed++) {
  const input = randomCase(seed);
  const res = solve(input);
  cases.push({
    seed,
    members: input.members,
    budgetsCents: input.members.map((m) => String((input.budgets?.[m] ?? 0n) / CENT)),
    invoices: input.invoices.map((i) => ({
      debtor: input.members.indexOf(i.debtor),
      seller: input.members.indexOf(i.seller),
      outstandingCents: String(i.outstanding / CENT),
      days: i.daysOverdue,
    })),
    objective: String(res.objective),
    closedCents: String(res.closed / CENT),
  });
}
process.stdout.write(JSON.stringify(cases));
