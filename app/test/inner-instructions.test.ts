// Agave answers simulateTransaction inner instructions in parsed form for System, SPL Token and the ATA
// program (observed on solana-test-validator 4.1.2). The relayer policy must see the same facts as with the compiled form.

import assert from "node:assert/strict";
import { test } from "node:test";
import { getBase58Encoder, type Address } from "@solana/kit";
import { normalizeInnerInstruction } from "../app/api/_lib/inner-instructions.ts";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "../app/api/_lib/relay-policy.ts";

const RELAYER = "6AvwB91NJU7jwjouLhxnR61BHxKjYxmnBT4bg673HTHf";
const MINT = "jbNB1nPrwcppE1zHHp1wgzyxJxaWq7wQvFMrKvjDppx";
const ATA = "6D9y1ecDA4QYRMpqELpYVvmzPrWJ53RTwHJoQA1fweHj";
const keys = [RELAYER, ATA, MINT, SYSTEM_PROGRAM, TOKEN_PROGRAM, ATA_PROGRAM] as Address[];
const bytes = (data: string) => Array.from(getBase58Encoder().encode(data));

test("parsed System createAccount keeps the funder at position 0 and the createAccount tag", () => {
  const ix = normalizeInnerInstruction(
    { program: "system", programId: SYSTEM_PROGRAM, stackHeight: 2, parsed: { type: "createAccount", info: { lamports: "2039280", newAccount: ATA, owner: TOKEN_PROGRAM, source: RELAYER, space: "165" } } },
    keys,
  );
  assert.deepEqual(ix.accounts, [0, 1]);
  assert.equal(ix.programIdIndex, 3);
  assert.equal(ix.stackHeight, 2);
  assert.deepEqual(bytes(ix.data), [0, 0, 0, 0]);
});

test("parsed System transfer: source 0, tag 2", () => {
  const ix = normalizeInnerInstruction(
    { programId: SYSTEM_PROGRAM, stackHeight: 3, parsed: { type: "transfer", info: { destination: ATA, lamports: "1", source: RELAYER } } },
    keys,
  );
  assert.deepEqual(ix.accounts, [0, 1]);
  assert.deepEqual(bytes(ix.data), [2, 0, 0, 0]);
});

test("a parsed token instruction exposes every address, so the relayer is found wherever it appears", () => {
  const ix = normalizeInnerInstruction(
    { programId: TOKEN_PROGRAM, stackHeight: 2, parsed: { type: "transferChecked", info: { authority: RELAYER, destination: ATA, mint: MINT, source: ATA, tokenAmount: { amount: "1", decimals: 6 } } } },
    keys,
  );
  assert.ok(ix.accounts.includes(0));
  assert.equal(ix.programIdIndex, 4);
});

test("a parsed token instruction without the relayer does not contain index 0", () => {
  const ix = normalizeInnerInstruction(
    { programId: TOKEN_PROGRAM, stackHeight: 3, parsed: { type: "getAccountDataSize", info: { extensionTypes: ["immutableOwner"], mint: MINT } } },
    keys,
  );
  assert.deepEqual(ix.accounts, [2]);
});

test("parsed ATA createIdempotent maps to the ATA layout: funder first, tag 1", () => {
  const ix = normalizeInnerInstruction(
    { programId: ATA_PROGRAM, stackHeight: 2, parsed: { type: "createIdempotent", info: { account: ATA, mint: MINT, source: RELAYER, systemProgram: SYSTEM_PROGRAM, tokenProgram: TOKEN_PROGRAM, wallet: MINT } } },
    keys,
  );
  assert.equal(ix.accounts[0], 0);
  assert.deepEqual(bytes(ix.data), [1]);
});

test("compiled and partially decoded forms pass through; unknown addresses map to -1", () => {
  const compiled = normalizeInnerInstruction({ programIdIndex: 3, accounts: [0, 1], data: "3Bxs4h24hBtQy9rw", stackHeight: 2 }, keys);
  assert.deepEqual(compiled.accounts, [0, 1]);
  const decoded = normalizeInnerInstruction(
    { programId: SYSTEM_PROGRAM, accounts: [RELAYER, "11111111111111111111111111111112"], data: "3Bxs4h24hBtQy9rw", stackHeight: 2 },
    keys,
  );
  assert.deepEqual(decoded.accounts, [0, -1]);
});

test("a parsed instruction of an unknown type cannot match any allowed shape", () => {
  const ix = normalizeInnerInstruction({ programId: SYSTEM_PROGRAM, stackHeight: 2, parsed: { type: "assign", info: { account: RELAYER, owner: ATA } } }, keys);
  assert.deepEqual(bytes(ix.data), [255, 255, 255, 255]);
});
