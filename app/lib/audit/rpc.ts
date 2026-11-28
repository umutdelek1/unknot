import { createDefaultRpcTransport, createSolanaRpcFromTransport } from "@solana/kit";
import { browserRpc } from "../sandbox/chain.ts";

export function auditRpc(origin: string, input: string) {
  const value = input.trim();
  if (!value) return { rpc: browserRpc(origin), source: "Sandbox RPC", custom: false };

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Enter a complete HTTP or HTTPS RPC URL.");
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error("Enter an HTTP or HTTPS RPC URL without login credentials or a fragment.");
  }
  if (url.origin === origin) throw new Error("Enter an RPC URL outside the sandbox site.");

  const transport = createDefaultRpcTransport({ url: url.href });
  const rpc = createSolanaRpcFromTransport(({ payload, signal }) => {
    const timeout = AbortSignal.timeout(15_000);
    return transport({ payload, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  });
  return { rpc, source: url.host, custom: true };
}
