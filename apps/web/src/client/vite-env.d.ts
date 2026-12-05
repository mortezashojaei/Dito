/// <reference types="vite/client" />

interface EthereumProvider {
  on?(event: string, listener: () => void): void;
  removeListener?(event: string, listener: () => void): void;
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

interface Window {
  ethereum?: EthereumProvider;
}
