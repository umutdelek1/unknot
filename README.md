# Unknot

Unknot settles debtor-accepted supply-chain invoices against each other with the least cash. A Solana (Anchor) program
enforces the result: it checks every cycle, budget and payout, and anyone can audit a round from chain data. The
demo runs on devnet and on a local validator; all demo figures are a simulation.

- Spec: [`docs/SPEC.md`](docs/SPEC.md) (Turkish). Design: [`docs/DESIGN.md`](docs/DESIGN.md). Plan: [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md).
- Attack to test matrix (generated from the test run): [`docs/attack-matrix.md`](docs/attack-matrix.md).
- Invoices are read from Peppol BIS 3 UBL compatible files.
- Deploying the devnet sandbox: [`docs/deploy.md`](docs/deploy.md).

## Reproduce in three commands

```bash
pnpm install --frozen-lockfile && anchor build --ignore-keys
pnpm -r typecheck && pnpm -r test && cargo test -p unknot && node scripts/attack-matrix.ts --check
pnpm e2e:local
```

What each one does, versions and options: [`docs/REPRODUCE.md`](docs/REPRODUCE.md).

## Layout

`programs/unknot` (Anchor program), `packages/solver`, `packages/ubl`, `packages/client` (Codama), `app` (Next.js and
API routes), `scripts`, `reference-models` (Python models and expected vectors).

## License

MIT
