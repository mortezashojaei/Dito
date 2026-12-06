import { explorerAddress, explorerTx, type Network } from "@dito/chain";
import { shortAddress } from "./Marks";

export function TransactionLink({ hash, network, local = false }: { hash: string; network: Network; local?: boolean }) {
  const short = `${hash.slice(0, 8)}…${hash.slice(-4)}`;
  if (local) return <span className="mono" title="Simulated locally">{short}</span>;
  return (
    <a className="mono" href={explorerTx(network, hash)} target="_blank" rel="noreferrer" title={hash}>
      {short} ↗
    </a>
  );
}

export function AddressLink({ address, network, local = false }: { address: string; network: Network; local?: boolean }) {
  if (local) return <span className="mono" title={address}>{shortAddress(address)}</span>;
  return (
    <a className="mono" href={explorerAddress(network, address)} target="_blank" rel="noreferrer" title={address}>
      {shortAddress(address)} ↗
    </a>
  );
}
