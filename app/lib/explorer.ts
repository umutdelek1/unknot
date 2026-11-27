// Solana Explorer links. Devnet only for the hackathon build.
export type ExplorerCluster = "devnet" | "mainnet-beta";

export function explorerTxUrl(signature: string, cluster: ExplorerCluster = "devnet"): string {
  const suffix = cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`;
  return `https://explorer.solana.com/tx/${signature}${suffix}`;
}

export function explorerAddressUrl(address: string, cluster: ExplorerCluster = "devnet"): string {
  const suffix = cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`;
  return `https://explorer.solana.com/address/${address}${suffix}`;
}
