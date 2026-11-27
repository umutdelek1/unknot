import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getAcceptInvoiceDiscriminatorBytes,
  getAddMemberDiscriminatorBytes,
  getCreateInvoiceInstructionDataEncoder,
  getDepositBudgetInstructionDataEncoder,
  getOpenRoundDiscriminatorBytes,
} from "../src/generated/index.ts";
import { unknotInstructionAccountNames } from "../src/instruction-accounts.ts";

test("account names follow the IDL order, payer included", () => {
  const createInvoice = getCreateInvoiceInstructionDataEncoder().encode({
    invKey: new Uint8Array(32),
    amount: 10_000n,
    dueTs: 0n,
    ublHash: new Uint8Array(32),
  });
  assert.deepEqual(unknotInstructionAccountNames(createInvoice), [
    "sellerOps",
    "payer",
    "cluster",
    "seller",
    "debtor",
    "invoice",
    "systemProgram",
  ]);
  const deposit = getDepositBudgetInstructionDataEncoder().encode({ amount: 0n });
  assert.equal(unknotInstructionAccountNames(deposit)?.[7], "source", "optional accounts keep their position");
  assert.deepEqual(unknotInstructionAccountNames(getAcceptInvoiceDiscriminatorBytes()), ["debtorOps", "debtor", "invoice"]);
});

test("unknown or truncated data gives null", () => {
  assert.equal(unknotInstructionAccountNames(new Uint8Array(8)), null);
  assert.equal(unknotInstructionAccountNames(new Uint8Array()), null);
  assert.equal(unknotInstructionAccountNames(getAddMemberDiscriminatorBytes()), null, "args missing");
  assert.equal(unknotInstructionAccountNames(getOpenRoundDiscriminatorBytes()), null, "args missing");
});
