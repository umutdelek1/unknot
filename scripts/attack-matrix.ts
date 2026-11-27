// Builds docs/attack-matrix.md from the output of the program tests.
//
//   node scripts/attack-matrix.ts            run `cargo test -p unknot -- --show-output`, write the file
//   node scripts/attack-matrix.ts --build    run `anchor build` first
//   node scripts/attack-matrix.ts --log F    read a saved `cargo test -p unknot -- --show-output 2>&1` log
//   node scripts/attack-matrix.ts --check    exit 1 if docs/attack-matrix.md is not what the run produces
//
// Rows, attacks and blocking checks come from the "Saldırı → test matrisi" table in
// docs/SPEC.md. Everything else comes from the test run: the tests print
// `[attack-matrix] test=<name> row=<n>`, one `rejected=<error>` line per attack
// transaction whose error was asserted and after which every watched account was
// byte-for-byte unchanged, and `liveness=<text>` for operations that must succeed
// (programs/unknot/tests/common/mod.rs). libtest's own `test <name> ... ok` lines give
// the result. Nothing in the table is written by hand.
//
// Exits 1 if a row has no passing test, a test the SPEC names is missing or failed,
// a matrix test asserted nothing, or an error name is not in the SPEC's list.

import { openSync, closeSync, readFileSync, readdirSync, statSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const specPath = join(root, "docs/SPEC.md");
const outPath = join(root, "docs/attack-matrix.md");
const CARGO_ARGS = ["test", "-p", "unknot", "--", "--show-output"];

type SpecRow = { row: number; attack: string; control: string; tests: string[] };
type TestRun = {
  file: string;
  name: string;
  result: "ok" | "FAILED" | "ignored" | "missing";
  rows: number[];
  rejected: string[];
  liveness: string[];
};

// --- arguments -------------------------------------------------------------------------

function parseArgs(argv: string[]): { log?: string; check: boolean; build: boolean } {
  const out: { log?: string; check: boolean; build: boolean } = { check: false, build: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--check") out.check = true;
    else if (a === "--build") out.build = true;
    else if (a === "--log") {
      const v = argv[++i];
      if (!v) throw new Error("--log needs a file");
      out.log = v;
    } else throw new Error(`unknown argument ${a}`);
  }
  return out;
}

// --- docs/SPEC.md ----------------------------------------------------------------------

function unescapeMd(s: string): string {
  return s.replace(/\\([_*|\[\]])/g, "$1").trim();
}

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(unescapeMd);
}

function parseSpec(md: string): { rows: SpecRow[]; errors: Set<string> } {
  const lines = md.split("\n");
  const start = lines.findIndex((l) => l.startsWith("## Saldırı → test matrisi"));
  if (start < 0) throw new Error("docs/SPEC.md: section 'Saldırı → test matrisi' not found");
  const rows: SpecRow[] = [];
  let header: string[] | undefined;
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (!line.startsWith("|")) {
      if (header && rows.length > 0) break;
      continue;
    }
    const c = cells(line);
    if (!header) {
      header = c;
      if (c[0] !== "#" || !/Test/.test(c[3] ?? "")) throw new Error(`docs/SPEC.md: unexpected matrix header ${line}`);
      continue;
    }
    if (c.every((x) => /^:?-+:?$/.test(x))) continue;
    const row = Number(c[0]);
    if (!Number.isInteger(row)) throw new Error(`docs/SPEC.md: bad matrix row ${line}`);
    rows.push({
      row,
      attack: c[1] ?? "",
      control: c[2] ?? "",
      tests: (c[3] ?? "").split(",").map((t) => t.trim()).filter(Boolean),
    });
  }
  rows.forEach((r, i) => {
    if (r.row !== i + 1) throw new Error(`docs/SPEC.md: matrix rows are not 1..n (row ${r.row} at position ${i + 1})`);
  });

  const errLine = lines.find((l) => l.startsWith("**Hata kodları"));
  if (!errLine) throw new Error("docs/SPEC.md: error list ('Hata kodları') not found");
  const list = errLine.slice(errLine.indexOf(":**") + 3).split(". ")[0] ?? "";
  const errors = new Set(list.split(",").map((e) => (/[A-Z][A-Za-z]+/.exec(e) ?? [""])[0]).filter(Boolean));
  return { rows, errors };
}

// --- cargo test output -----------------------------------------------------------------

function runCargo(build: boolean): string {
  if (build) {
    const b = spawnSync("anchor", ["build"], { cwd: root, stdio: "inherit" });
    if (b.error || b.status !== 0) throw new Error(`anchor build failed${b.error ? `: ${b.error.message}` : ""}`);
  } else {
    assertProgramFresh();
  }
  // One file for stdout and stderr keeps cargo's "Running tests/x.rs" lines (stderr)
  // in order with the test binaries' output (stdout).
  const dir = mkdtempSync(join(tmpdir(), "attack-matrix-"));
  const logPath = join(dir, "cargo-test.log");
  const fd = openSync(logPath, "w");
  try {
    const r = spawnSync("cargo", CARGO_ARGS, { cwd: root, stdio: ["ignore", fd, fd] });
    if (r.error) throw new Error(`cannot run cargo: ${r.error.message}`);
  } finally {
    closeSync(fd);
  }
  const log = readFileSync(logPath, "utf8");
  rmSync(dir, { recursive: true, force: true });
  process.stdout.write(log);
  return log;
}

/** The tests load target/deploy/unknot.so; a build older than the sources tests old code. */
function assertProgramFresh(): void {
  const so = join(root, "target/deploy/unknot.so");
  let soTime: number;
  try {
    soTime = statSync(so).mtimeMs;
  } catch {
    throw new Error("target/deploy/unknot.so not found: run `anchor build` (or pass --build)");
  }
  const walk = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  const stale = walk(join(root, "programs/unknot/src")).filter((f) => statSync(f).mtimeMs > soTime);
  if (stale.length > 0) {
    throw new Error(`target/deploy/unknot.so is older than ${stale.map((f) => f.slice(root.length + 1)).join(", ")}: run \`anchor build\` (or pass --build)`);
  }
}

function parseCargo(log: string): { tests: Map<string, TestRun>; summaries: string[] } {
  const tests = new Map<string, TestRun>();
  const summaries: string[] = [];
  let file = "?";
  const get = (name: string): TestRun => {
    const key = `${file}::${name}`;
    let t = tests.get(key);
    if (!t) {
      t = { file, name, result: "missing", rows: [], rejected: [], liveness: [] };
      tests.set(key, t);
    }
    return t;
  };
  for (const line of log.split("\n")) {
    const running = /^\s*Running (?:unittests )?(\S+)/.exec(line);
    if (running) {
      // "tests/attacks.rs", "src/lib.rs" (paths relative to programs/unknot)
      file = running[1]!;
      continue;
    }
    if (/^\s*Doc-tests \S+/.test(line)) {
      file = "doc-tests";
      continue;
    }
    const result = /^test (\S+) \.\.\. (ok|FAILED|ignored)\s*$/.exec(line);
    if (result) get(result[1]!).result = result[2] as TestRun["result"];
    const marker = /\[attack-matrix\] test=(\S+) (row|rejected|liveness)=(.*)$/.exec(line);
    if (marker) {
      const t = get(marker[1]!);
      const value = marker[3]!.trim();
      if (marker[2] === "row") t.rows.push(Number(value));
      else if (marker[2] === "rejected") t.rejected.push(value);
      else t.liveness.push(value);
    }
    const summary = /^test result: (.*?)(?:; finished in .*)?$/.exec(line);
    if (summary && file !== "?") summaries.push(`${file}: ${summary[1]}`);
  }
  return { tests, summaries };
}

// --- table -----------------------------------------------------------------------------

function errorCell(t: TestRun): string {
  const counts = new Map<string, number>();
  for (const e of t.rejected) counts.set(e, (counts.get(e) ?? 0) + 1);
  if (counts.size === 0) return "—";
  return [...counts]
    .map(([e, n]) => {
      const m = /^(\S+)(?: \((Anchor|System)\))?$/.exec(e);
      const label = m ? `\`${m[1]}\`${m[2] ? ` (${m[2]})` : ""}` : `\`${e}\``;
      return `${label} ×${n}`;
    })
    .join(", ");
}

function resultCell(t: TestRun): string {
  if (t.result === "missing") return "**eksik**";
  if (t.result !== "ok") return `**${t.result}**`;
  const parts = ["ok"];
  if (t.rejected.length > 0) parts.push(`${t.rejected.length} red, hesaplar değişmedi`);
  if (t.liveness.length > 0) parts.push(`başarılı: ${t.liveness.join("; ")}`);
  return parts.join(" · ");
}

function esc(s: string): string {
  return s.replace(/\|/g, "\\|");
}

function build(spec: { rows: SpecRow[]; errors: Set<string> }, run: ReturnType<typeof parseCargo>): { md: string; problems: string[] } {
  const problems: string[] = [];
  const all = [...run.tests.values()];
  const byName = (name: string) => all.filter((t) => t.name === name);
  const matrixTests = all.filter((t) => t.rows.length > 0);

  for (const t of matrixTests) {
    if (t.rows.length > 1) problems.push(`${t.file}::${t.name} declares several rows (${t.rows.join(", ")})`);
    const row = t.rows[0]!;
    if (!spec.rows.some((r) => r.row === row)) problems.push(`${t.file}::${t.name} declares row ${row}, which is not in the SPEC`);
    if (t.result !== "ok") problems.push(`${t.file}::${t.name} (row ${row}): ${t.result}`);
    if (t.rejected.length === 0 && t.liveness.length === 0) problems.push(`${t.file}::${t.name} (row ${row}) asserted no rejection and no liveness step`);
    for (const e of t.rejected) {
      const name = e.replace(/ \((Anchor|System)\)$/, "");
      if (name === e && !spec.errors.has(name)) problems.push(`${t.file}::${t.name}: error ${e} is not in the SPEC's list`);
    }
  }

  const lines: string[] = [];
  lines.push("# Saldırı → test matrisi: sonuçlar");
  lines.push("");
  lines.push(
    "Bu dosya `node scripts/attack-matrix.ts` ile `cargo test -p unknot -- --show-output` çıktısından üretilir; elle düzenlenmez. " +
      "Test dosyaları `programs/unknot/` altındadır. Satır numarası, saldırı ve engelleyen kontrol `docs/SPEC.md` \"Saldırı → test matrisi\" tablosundan; test, hata adı ve sonuç testlerin yazdığı `[attack-matrix]` satırlarından ve libtest'in sonuç satırlarından gelir.",
  );
  lines.push("");
  lines.push(
    "**Hata adı:** testin gönderdiği ve reddedilen saldırı işlemlerinin hatası, ×N kaç işlem olduğunu gösterir. Her biri için hem hata kodu hem adı doğrulandı ve işlemden sonra kümenin, üyelerin, faturaların, turların, MemberRound hesaplarının, kasaların, ödeme hesaplarının ve testin eklediği hesapların (lamport + veri) bayt bayt aynı kaldığı kontrol edildi. " +
      "\"(Anchor)\" ve \"(System)\": SPEC listesinde adı olmayan, Anchor'ın ya da System Program'ın kendi hatası (plan §1.5). \"(ek)\": SPEC tablosunda adı geçmeyen ek test. **Sonuç:** libtest sonucu, reddedilen işlem sayısı ve canlılık adımları.",
  );
  lines.push("");
  lines.push("| # | Saldırı | Engelleyen kontrol | Test dosyası::test adı | Hata adı | Sonuç |");
  lines.push("| --- | --- | --- | --- | --- | --- |");

  let passedRows = 0;
  for (const r of spec.rows) {
    const named = r.tests.flatMap((n) => {
      const found = byName(n);
      if (found.length === 0) {
        problems.push(`row ${r.row}: ${n} (named in the SPEC) did not run`);
        return [{ file: "?", name: n, result: "missing", rows: [r.row], rejected: [], liveness: [] } as TestRun];
      }
      for (const t of found) {
        if (t.rows[0] !== r.row) problems.push(`row ${r.row}: ${t.file}::${n} does not declare attack_row(${r.row})`);
      }
      return found;
    });
    const extra = matrixTests
      .filter((t) => t.rows[0] === r.row && !r.tests.includes(t.name))
      .sort((a, b) => `${a.file}::${a.name}`.localeCompare(`${b.file}::${b.name}`));
    const group = [...named, ...extra];
    if (group.length === 0) problems.push(`row ${r.row}: no test`);
    if (group.length > 0 && group.every((t) => t.result === "ok" && t.rows[0] === r.row)) passedRows++;
    group.forEach((t, i) => {
      const testCell = `\`${t.file}::${t.name}\`${r.tests.includes(t.name) ? "" : " (ek)"}`;
      lines.push(
        `| ${i === 0 ? r.row : ""} | ${i === 0 ? esc(r.attack) : ""} | ${i === 0 ? esc(r.control) : ""} | ${testCell} | ${errorCell(t)} | ${esc(resultCell(t))} |`,
      );
    });
  }

  const shown = new Set(spec.rows.flatMap((r) => [...r.tests, ...matrixTests.filter((t) => t.rows[0] === r.row).map((t) => t.name)]));
  const rejectedTotal = matrixTests.reduce((n, t) => n + t.rejected.length, 0);
  lines.push("");
  lines.push(
    `**Özet:** ${passedRows}/${spec.rows.length} satır geçti · ${shown.size} test · ${rejectedTotal} reddedilen saldırı işlemi, hiçbiri hesap değiştirmedi.`,
  );
  lines.push("");
  lines.push("## cargo test özeti");
  lines.push("");
  lines.push("```");
  for (const s of run.summaries) lines.push(s);
  lines.push("```");
  lines.push("");
  return { md: lines.join("\n"), problems };
}

// --- main ------------------------------------------------------------------------------

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const spec = parseSpec(readFileSync(specPath, "utf8"));
  const log = args.log ? readFileSync(args.log, "utf8") : runCargo(args.build);
  const run = parseCargo(log);
  if (run.tests.size === 0) throw new Error("no test results in the cargo output");
  const { md, problems } = build(spec, run);

  if (args.check) {
    let current = "";
    try {
      current = readFileSync(outPath, "utf8");
    } catch {
      // missing file: reported below
    }
    if (current !== md) problems.push("docs/attack-matrix.md is out of date: run `node scripts/attack-matrix.ts`");
  } else {
    writeFileSync(outPath, md);
    console.log(`\nwrote ${outPath.slice(root.length + 1)}`);
  }
  if (problems.length > 0) {
    console.error(`\nattack matrix: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`attack matrix: all ${spec.rows.length} rows pass`);
}

try {
  main();
} catch (e) {
  console.error(`attack-matrix: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
