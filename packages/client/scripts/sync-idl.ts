// Copies the IDL that `anchor build` wrote to target/idl into packages/client/idl,
// so the generated client and the PDA tests have a committed IDL snapshot to read
// (target/ is not in git). Run through `pnpm codama`.

import { copyFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const from = fileURLToPath(new URL("../../../target/idl/unknot.json", import.meta.url));
const to = fileURLToPath(new URL("../idl/unknot.json", import.meta.url));

if (!existsSync(from)) {
  console.error(`missing ${from}; run \`anchor build\` first`);
  process.exit(1);
}
copyFileSync(from, to);
console.log(`IDL copied to ${to}`);
