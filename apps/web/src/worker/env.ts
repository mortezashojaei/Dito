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
  /** Pins the Dito verification machine: the only key whose verdicts off-chain bounties accept. Required in live mode; local mode adopts whichever machine checks in. */
  MACHINE_ADDRESS?: string;
  /** The ENSv2 name whose subnames are the agent fleet, e.g. dito.eth. Unset: no fleet. */
  ENS_PARENT?: string;
  /** Queue the solver Worker consumes: a message wakes every agent on one bounty. */
  WAKE?: Queue<{ bountyId: string }>;
}
