# Unknot — project memory for Claude Code

Unknot settles debtor-accepted supply-chain invoices against each other with the least cash, enforced by a Solana (Anchor) program. Hackathon build (Dev3pack, 27–29 Nov 2026). The source of truth is `docs/SPEC.md` (Turkish). If code and spec disagree, stop and ask; do not silently pick one.

## Layout
- `programs/unknot/` — Anchor program (Rust)
- `packages/solver/` — deterministic solver, TypeScript (Klein negative-cycle canceling with a vault node). Done and tested; orders addresses by raw 32 bytes, same as `Pubkey` ordering the program must use
- `packages/ubl/` — Peppol BIS 3 UBL parser + shared `normalize()` helpers
- `packages/client/` — Codama-generated client (do not hand-edit `generated/`)
- `app/` — Next.js web app (cluster panel, round screen, attack panel, verify page) + relayer API routes
- `scripts/` — devnet bootstrap, demo data, mint setup
- `reference-models/` — Python models and `demo_expected.json` (expected x vectors); read-only

## Commands
- Build program: `anchor build`
- Program tests (LiteSVM): `cargo test -p unknot` (or the command in `Anchor.toml`)
- JS tests: `pnpm -r test`
- Solver tests: `pnpm --filter ./packages/solver test` (node:test; package name `@unknot/solver`)
- Solver vs LP (HiGHS via scipy): `pnpm --filter ./packages/solver lp-crosscheck`
- Regenerate client after any IDL change: `pnpm codama` 

## Hard rules (program)
- No `unwrap()`/`expect()` in program code. All arithmetic checked. `overflow-checks = true` in release profile.
- Every account in `remaining_accounts` is validated by hand: owner == program id, discriminator, `cluster`/`round` back-reference, writable, strictly ascending address order.
- `claim` checks the destination == ATA(member.payout_owner, mint, token_program) FIRST.
- Amount 0 → no transfer and no ATA creation.
- Token: SPL Token, or Token-2022 only when the mint has no extensions. Use `token_interface` + `transfer_checked`.
- Invoice and Round accounts are never closed.
- Error names must match the list in `docs/SPEC.md` (the UI shows them by name).
- One directed test per attack in the attack→test matrix; random tests alone are not enough.

## UI
- `docs/DESIGN.md` ("The Ledger") is the single source for the interface. No shadows, gradients, glow, blur, Inter, emoji, radius > 8px. Run its §13 checklist after any UI change.

## Hard rules (repo)
- Never commit keypairs (`id.json`, `target/deploy/*-keypair.json`, `.env*`). Server keys live in env vars only, devnet only.
- Demo numbers on screen are read from chain accounts/events, never hard-coded.
- Avoid these words in UI/README: "first", "unrivaled", "private", "pseudonymous", "provably optimal", "Peppol integrated/certified", "legally final", "MiCA compliant", and any savings figure without a source. Say "Peppol BIS 3 UBL compatible". Call synthetic numbers "simulation".
- Code, comments, commit messages and README in English.

## Environment
- Windows host → everything runs inside WSL2 Ubuntu, repo lives in the Linux filesystem (`~/unknot`), not `/mnt/c`.
- Devnet RPC URL comes from `SOLANA_RPC_URL`; keep polling sparse (public devnet limits).

## Workflow
- Plan first for anything touching more than one file in `programs/`.
- After a change: build, run the relevant tests, paste the test output as evidence.
- When compacting, keep: list of modified files, failing tests, open TODOs from the spec gates.

## Redesign rules (frontend upgrade, branch `redesign`)
Every redesign step inherits these. Plan and direction: `docs/design/DIRECTION.md`, `docs/design/PLAN.md`; findings: `docs/design/AUDIT.md`. Where they lift a `docs/DESIGN.md` ban (shadows, texture), they win; everything else in DESIGN.md still holds.
- Never touch `programs/`, `docs/SPEC.md`, chain/relayer/API logic (`app/app/api/`, `app/lib/sandbox/{chain,tx,round,setup,attacks,api}.ts`, `app/lib/audit/{read,checks}.ts`), the solver, data flow, Peppol/UBL or PDF/notice generation.
- Every figure on screen comes from chain data (or the dev-only fixtures in `app/lib/dev/fixtures`); unreadable = "—". No hard-coded demo figures in production code.
- Keep all existing tests, `data-testid` attributes, aria labels, EN/TR i18n (add natural accounting-tone Turkish for every new string in `app/lib/i18n.ts`), Start over, `prefers-reduced-motion` support.
- One primary action per screen. Red only for on-chain rejections.
- Banned words (EN and TR): first, private, anonymous, provably optimal, Peppol certified, revolutionary, seamless, magic; ilk, gizli, anonim, kanıtlanabilir en iyi, Peppol sertifikalı, devrim, kusursuz, sihir. (Plus the repo list above.)
- No new runtime dependency unless clearly worth it (say why in the commit). Fonts via `next/font`.
- Layout stability: reserve space for async content, tabular numbers, fixed widths for changing labels and buttons, no layout shift.
- Every step ends with `pnpm -r test`, `pnpm -r typecheck` and `pnpm --filter @unknot/app build` passing, fixture screenshots refreshed (`pnpm --filter @unknot/app dev`, then `node app/scripts/design-screenshots.mjs --base http://localhost:3000 --out docs/design/<step>`), then commit and push to `redesign`.
- Fixture screens: `/dev/fixtures/<id>` (dev server only; production answers 404). They run the real screens against a simulated demo ledger; add `?lang=tr` for Turkish.
