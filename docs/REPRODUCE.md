# Reproduce in three commands

Everything below runs on Linux (on Windows: inside WSL2 Ubuntu, with the repo in the Linux filesystem, not `/mnt/c`).
Pinned versions: Node >= 22.18, pnpm 10.28, Rust from `rust-toolchain.toml`, Solana CLI 4.1.2, Anchor 1.2.2.
Nothing here needs a wallet, a devnet account or a key: the local run creates throwaway keys in a temp directory.

## 1. Install and build

```bash
pnpm install --frozen-lockfile && anchor build --ignore-keys
```

Installs the JS workspace and builds `target/deploy/unknot.so`. `--ignore-keys` lets it build without the program
keypair, which is never in the repo.

## 2. Tests

```bash
pnpm -r typecheck && pnpm -r test && cargo test -p unknot && node scripts/attack-matrix.ts --check
```

- `pnpm -r test`: UBL parser, solver, Codama client and app route tests.
- `cargo test -p unknot`: program tests on LiteSVM, one directed test per attack.
- `attack-matrix.ts --check` fails if `docs/attack-matrix.md` is not what the test run produces (all 18 rows must pass).
- Optional cross-check of the solver against an LP: `pnpm --filter ./packages/solver lp-crosscheck` (needs scipy).

## 3. Local demo (validator + app + browser)

```bash
pnpm e2e:local
```

Starts `solana-test-validator` with the built program, creates a tEURC test mint, starts the app, and drives it in
Chromium (Playwright): new cluster (nine invoices), upload and acceptance of the tenth UBL invoice, Round 1
(EUR 33,000 closed, no cash), the four Fraud desk attacks (each refused with its program error name), Round 2
(EUR 37,900 closed with EUR 15,400 cash), the payout theft after the settlement (WrongPayoutAccount), all claims, the
settlement notices, and the Audit page of both rounds (9 checks each). Expected numbers come from `reference-models/demo_expected.json`. At the end the validator and
the server are stopped. It takes about 5 minutes and prints `[e2e] PASSED`.

Options: `pnpm e2e:local -- --no-build` reuses `app/.next`; `SHOTS_DIR=/some/dir pnpm e2e:local` saves screenshots;
`E2E_APP_PORT` and `RPC_PORT` change the ports (default 3100 and 8899).

To click through the demo yourself instead:

```bash
pnpm --filter @unknot/app chain:up   # prints the env file path
set -a; . <that env file>; set +a; pnpm --filter @unknot/app build && pnpm --filter @unknot/app start
pnpm --filter @unknot/app chain:down
```

## Deployed program and verifiable build

Submission check (2026-11-29): the program bytes in the devnet ProgramData account of
`EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k` hash to `399eefdafaee5c3a5b6852266b3cf4fb74143c2d1835ae88c6f601a3749030be`,
the sha256 of the local `anchor build`. Method and slot: [`devnet-run.md`](devnet-run.md#submission-check-of-the-deployed-program-2026-11-29).

That read of the chain was the check for the submission. The `solana-verify` verifiable build (Docker) was not run in
the environment where the submission was prepared: `solana-verify` is not installed there and no Docker daemon is
running. To run it on a machine with both:

```bash
solana-verify build --library-name unknot
solana-verify get-executable-hash target/deploy/unknot.so
solana-verify get-program-hash -u https://api.devnet.solana.com EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k
```

The Docker build pins its own toolchain image, so its `.so` can differ from the local `anchor build` above.

## CI

Every push runs `.github/workflows/ci.yml` (typecheck, JS tests, build, `anchor build`, clippy, program tests, attack
matrix check). The browser run is `.github/workflows/e2e.yml`, started by hand from the Actions tab (workflow_dispatch).
