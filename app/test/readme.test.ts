// README against the SPEC "Repo ve README kontrol listesi" (spec audit 2026-11-28, item 1): what the jury reads in the
// first two minutes, in the SPEC's order, and kept in step with the code it describes.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const readme = read("README.md");
const devnet = JSON.parse(read("scripts/devnet.json")) as { programId: string };
const idl = JSON.parse(read("packages/client/idl/unknot.json")) as { instructions: { name: string }[] };

/** Index of the first line that starts with `heading`; -1 when missing. */
const at = (heading: string) => readme.split("\n").findIndex((l) => l.startsWith(heading));

test("README: the SPEC checklist sections, in order", () => {
  const order = [
    "## Try it",
    "## Program",
    "## Reproduce in three commands",
    "## Instructions",
    "## Attack → test → error",
    "## Trust model and limitations",
    "## Prior work",
    "## Related work",
  ];
  const lines = order.map(at);
  order.forEach((h, i) => assert.ok(lines[i]! >= 0, `missing section "${h}"`));
  assert.deepEqual([...lines].sort((a, b) => a - b), lines, `sections out of order: ${order.join(" / ")}`);
  assert.ok(at("## Scaling path") > 0, "scaling path (SPEC: README only)");
});

test("README: sandbox link and video line at the top, program id with its Explorer link and build hash", () => {
  const top = readme.split("\n").slice(0, 12).join("\n");
  assert.match(top, /https:\/\/unknot-umut-28c4\.vercel\.app/, "sandbox link at the top");
  assert.match(top, /Video/i, "video line at the top");
  assert.ok(readme.includes(`https://explorer.solana.com/address/${devnet.programId}?cluster=devnet`), "program id linked to Explorer");
  const hash = /sha256: `([0-9a-f]{64})`/.exec(read("docs/devnet-run.md"))?.[1];
  assert.ok(hash && readme.includes(hash), "local build hash equal to docs/devnet-run.md");
});

test("README: the jury steps of SPEC 'İkinci aşama'", () => {
  for (const step of ["Create new cluster", "Round 1", "Round 2", "Fraud desk", "Audit"]) assert.ok(readme.includes(step), step);
});

test("README: one row per instruction of the IDL, and the round state diagram", () => {
  const section = readme.slice(readme.indexOf("## Instructions"), readme.indexOf("## Attack → test → error"));
  for (const { name } of idl.instructions) assert.ok(section.includes(`\`${name}\``), `instruction ${name} in the table`);
  assert.match(section, /stateDiagram/, "state diagram (Funding → Settled / Aborted)");
});

test("README: every directed attack test of docs/attack-matrix.md, with its file and error", () => {
  const section = readme.slice(readme.indexOf("## Attack → test → error"), readme.indexOf("## Trust model and limitations"));
  const tests = [...read("docs/attack-matrix.md").matchAll(/`(tests\/\w+\.rs)::(test_\w+)`/g)].map((m) => `${m[1]}::${m[2]}`);
  assert.ok(tests.length >= 20);
  for (const t of tests) assert.ok(section.includes(t), `${t} in the README table`);
});

test("README: trust model names the four limitations of the SPEC", () => {
  const section = readme.slice(readme.indexOf("## Trust model and limitations"), readme.indexOf("## Prior work"));
  for (const want of [/operator is trusted/i, /no privacy/i, /contract/i, /upgrade authority/i]) assert.match(section, want);
});

test("README: related work and concept sources of the SPEC", () => {
  for (const want of ["AJPES", "Cycles", "NetWrap", "Fleischman"]) assert.ok(readme.includes(want), want);
});

test("README: none of the words the project does not use", () => {
  const FORBIDDEN = /\b(first|unrivaled|private|pseudonymous|anonymous|provably optimal|revolutionary|seamless|magic)\b|peppol (integrated|certified)|legally final|mica compliant/i;
  const hit = FORBIDDEN.exec(readme);
  assert.equal(hit, null, `forbidden wording: "${hit?.[0]}"`);
  assert.ok(readme.includes("Peppol BIS 3 UBL compatible"));
  assert.doesNotMatch(readme, /checks every cycle/i, "the program checks legs, budgets and payouts, not cycles");
});

test("README links the CI workflow, prior work, and sandbox evidence", () => {
  assert.ok(readme.includes("/actions/workflows/ci.yml/badge.svg"));
  assert.ok(readme.includes("https://github.com/umutdelek1/takas/commit/0b49330"));
  for (const path of ["docs/devnet-run.md", "docs/devnet-eurc-run.md", "docs/e2e/kapi-2.md"]) {
    assert.ok(readme.includes(`(${path})`), path);
  }
  assert.match(readme, /IDL metadata authority.*program upgrade authority/i);
});
