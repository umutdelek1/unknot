#!/usr/bin/env node
// Copies the 10 demo UBL invoices (packages/ubl/fixtures/demo) into public/demo-ubl so the browser
// can fetch them: the sandbox's "Create new cluster" parses these files and sends them on chain.
// The copy is generated (git-ignored); the fixtures stay the single source.

import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const from = join(here, "../../packages/ubl/fixtures/demo");
const to = join(here, "../public/demo-ubl");

rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true });
console.log(`demo-ubl: ${readdirSync(to).length} files copied to public/demo-ubl`);
