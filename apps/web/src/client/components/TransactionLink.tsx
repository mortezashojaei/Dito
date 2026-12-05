import type { RewardNetwork } from "@dito/model";
export function TransactionLink({ hash, network, local = false }: { hash: string; network: RewardNetwork; local?: boolean }) {
  const short = `${hash.slice(0, 8)}…${hash.slice(-4)}`;
  if (local) return <span className="mono">{short}</span>;
  const href = network === "hedera-testnet" ? `https://hashscan.io/testnet/transaction/${hash}` : `https://sepolia.etherscan.io/tx/${hash}`;
  return <a className="mono" href={href} target="_blank" rel="noreferrer" title={hash} aria-label={`View transaction ${short} in explorer`}>{short} ↗</a>;
}
