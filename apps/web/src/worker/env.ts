export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** "memory" simulates the escrow locally; anything else uses the deployed contracts. */
  CHAIN_MODE?: string;
  SEPOLIA_RPC_URL?: string;
  HEDERA_RPC_URL?: string;
  /** Optional convenience relayers. Anyone may relay a proof; these only pay the gas for it. */
  RELAYER_PRIVATE_KEY?: string;
  VERIFIER_PRIVATE_KEY?: string;
  HEDERA_RELAYER_PRIVATE_KEY?: string;
  HEDERA_PRIVATE_KEY?: string;
  /** Lets a new submission wake the GitHub Actions attestor at once instead of on its schedule. */
  GITHUB_DISPATCH_TOKEN?: string;
  GITHUB_REPOSITORY?: string;
}
