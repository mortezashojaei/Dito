import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { isAddress } from "viem";
import { walletError } from "./wallet";

type WalletState = { address: string | null; network: string | null; pending: boolean; error: string | null; connect: () => Promise<void> };
const WalletContext = createContext<WalletState | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [network, setNetwork] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const provider = window.ethereum;
    if (!provider) return;
    const [accounts, chain] = await Promise.all([
      provider.request({ method: "eth_accounts" }), provider.request({ method: "eth_chainId" }),
    ]);
    const first = Array.isArray(accounts) ? accounts[0] : null;
    setAddress(typeof first === "string" && isAddress(first) ? first : null);
    setNetwork(chain === "0xaa36a7" ? "Sepolia" : chain === "0x128" ? "Hedera testnet" : "Other network");
  }

  useEffect(() => {
    const provider = window.ethereum;
    const update = () => { void refresh().catch(() => { setAddress(null); setNetwork(null); }); };
    const disconnected = () => { setAddress(null); setNetwork(null); };
    update();
    provider?.on?.("accountsChanged", update);
    provider?.on?.("chainChanged", update);
    provider?.on?.("disconnect", disconnected);
    window.addEventListener("dito-wallet-change", update);
    window.addEventListener("ethereum#initialized", update);
    return () => {
      provider?.removeListener?.("accountsChanged", update);
      provider?.removeListener?.("chainChanged", update);
      provider?.removeListener?.("disconnect", disconnected);
      window.removeEventListener("dito-wallet-change", update);
      window.removeEventListener("ethereum#initialized", update);
    };
  }, []);

  async function connect() {
    setPending(true); setError(null);
    try {
      if (!window.ethereum) throw new Error("Open Dito in a wallet browser or install an Ethereum-compatible wallet.");
      await window.ethereum.request({ method: "eth_requestAccounts" });
      await refresh();
    } catch (caught) { setError(walletError(caught)); }
    finally { setPending(false); }
  }

  return <WalletContext.Provider value={{ address, network, pending, error, connect }}>{children}</WalletContext.Provider>;
}

export function useWallet() {
  const wallet = useContext(WalletContext);
  if (!wallet) throw new Error("WalletProvider is missing");
  return wallet;
}
