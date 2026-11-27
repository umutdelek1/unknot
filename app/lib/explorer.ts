// Solana Explorer links. Devnet only for the hackathon build.
export type ExplorerCluster = "devnet" | "mainnet-beta";

// Against a local validator ("localnet") links use Explorer's custom cluster; set once from /api/sandbox/config.
let localUrl: string | null = null;
export function setExplorerLocalUrl(url: string | null): void {
  localUrl = url;
}

function suffix(cluster: ExplorerCluster): string {
  if (localUrl) return `?cluster=custom&customUrl=${encodeURIComponent(localUrl)}`;
  return cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`;
}

export function explorerTxUrl(signature: string, cluster: ExplorerCluster = "devnet"): string {
  return `https://explorer.solana.com/tx/${signature}${suffix(cluster)}`;
}

export function explorerAddressUrl(address: string, cluster: ExplorerCluster = "devnet"): string {
  return `https://explorer.solana.com/address/${address}${suffix(cluster)}`;
}
