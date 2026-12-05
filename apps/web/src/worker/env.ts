export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  CHAIN_MODE?: string;
  SEPOLIA_RPC_URL?: string;
  ESCROW_ADDRESS?: string;
  VERIFIER_PRIVATE_KEY?: string;
  HEDERA_RPC_URL?: string;
  HEDERA_ESCROW_ADDRESS?: string;
  HEDERA_PRIVATE_KEY?: string;
}
