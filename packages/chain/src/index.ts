import {
  decodeAbiParameters,
  defineChain,
  encodeAbiParameters,
  getAddress,
  keccak256,
  parseEther,
  recoverTypedDataAddress,
  toBytes,
  type Address,
  type Hex,
  type PrivateKeyAccount,
} from "viem";
import deploymentsJson from "./deployments.json";
import {
  AttestorSetVerifier,
  BaselineFeeHook,
  BreakChecker,
  ColoringChecker,
  DitoEscrow,
  FactorChecker,
  LeakyToken,
  PackedFeeHook,
  SatChecker,
  TourChecker,
} from "./generated";

export const contracts = {
  DitoEscrow,
  AttestorSetVerifier,
  FactorChecker,
  TourChecker,
  SatChecker,
  ColoringChecker,
  BreakChecker,
  LeakyToken,
  BaselineFeeHook,
  PackedFeeHook,
};
export const escrowAbi = DitoEscrow.abi;
export const attestorSetAbi = AttestorSetVerifier.abi;
export const verifierAbi = FactorChecker.abi;

export const networks = ["sepolia", "hedera-testnet"] as const;
export type Network = (typeof networks)[number];

export const sepolia = defineChain({
  id: 11155111,
  name: "Sepolia",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://ethereum-sepolia-rpc.publicnode.com"] } },
  blockExplorers: { default: { name: "Etherscan", url: "https://sepolia.etherscan.io" } },
});

export const hederaTestnet = defineChain({
  id: 296,
  name: "Hedera Testnet",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: ["https://testnet.hashio.io/api"] } },
  blockExplorers: { default: { name: "HashScan", url: "https://hashscan.io/testnet" } },
});

export const memoryChainId = 31337;

export const networkInfo: Record<Network, { name: string; unit: string; chain: typeof sepolia | typeof hederaTestnet }> = {
  sepolia: { name: "Ethereum Sepolia", unit: "testnet ETH", chain: sepolia },
  "hedera-testnet": { name: "Hedera testnet", unit: "testnet HBAR", chain: hederaTestnet },
};

/** ENSIP-11 coin type for the Hedera testnet EVM chain. */
export const hederaEnsCoinType = 0x80000000 + 296;

export const checkerNames = ["factor", "tour", "sat", "coloring", "break"] as const;
export type CheckerName = (typeof checkerNames)[number];

export type Deployment = {
  escrow: Address;
  attestorSet: Address;
  checkers: Record<CheckerName, Address>;
  examples: { leakyToken: Address };
  deployedAt: string;
};

export function deploymentFor(network: Network): Deployment | null {
  const value = (deploymentsJson as Record<string, Deployment | null>)[network];
  return value ?? null;
}

/** A fixed set of addresses for the in-memory chain used in local development and tests. */
export const memoryDeployment: Deployment = {
  escrow: "0x00000000000000000000000000000000000E5C40",
  attestorSet: "0x00000000000000000000000000000000000A7735",
  checkers: {
    factor: "0x00000000000000000000000000000000000C0001",
    tour: "0x00000000000000000000000000000000000C0002",
    sat: "0x00000000000000000000000000000000000C0003",
    coloring: "0x00000000000000000000000000000000000C0004",
    break: "0x00000000000000000000000000000000000C0005",
  },
  examples: { leakyToken: "0x00000000000000000000000000000000000BAD01" },
  deployedAt: "local",
};

export function rewardAddress(input: {
  ensName: string | null;
  signedAddress: Address;
  resolvedAddress: Address | null;
}): Address | null {
  if (!input.ensName) return input.signedAddress;
  return input.resolvedAddress;
}

export function bountyKey(id: string): Hex {
  return keccak256(toBytes(id));
}

export function rewardWei(amount: string): bigint {
  return parseEther(amount);
}

/** Hedera contracts see value in tinybars (8 decimals); JSON-RPC reports weibars (18 decimals). */
export function eventAmountToWei(network: Network, amount: bigint): bigint {
  return network === "hedera-testnet" ? amount * 10_000_000_000n : amount;
}

export function deadlineSeconds(iso: string): number {
  return Math.floor(Date.parse(iso) / 1000);
}

export const modeIndex = { first: 0, best: 1 } as const;
export type WinMode = keyof typeof modeIndex;

export function specHash(spec: Hex): Hex {
  return keccak256(spec);
}

export function commitmentOf(bountyId: Hex, solver: Address, proof: Hex, salt: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "address" }, { type: "bytes32" }, { type: "bytes32" }],
      [bountyId, solver, keccak256(proof), salt],
    ),
  );
}

// Attestor sets ---------------------------------------------------------------

export type AttestorSpec = {
  attestors: Address[];
  threshold: number;
  moduleHash: Hex;
  paramsHash: Hex;
};

const attestorSpecTypes = [{ type: "address[]" }, { type: "uint256" }, { type: "bytes32" }, { type: "bytes32" }] as const;

export function encodeAttestorSpec(spec: AttestorSpec): Hex {
  return encodeAbiParameters(attestorSpecTypes, [
    spec.attestors.map((address) => getAddress(address)),
    BigInt(spec.threshold),
    spec.moduleHash,
    spec.paramsHash,
  ]);
}

export function decodeAttestorSpec(spec: Hex): AttestorSpec {
  const [attestors, threshold, moduleHash, paramsHash] = decodeAbiParameters(attestorSpecTypes, spec);
  return { attestors: [...attestors], threshold: Number(threshold), moduleHash, paramsHash };
}

export type Verdict = {
  bountyId: Hex;
  submissionHash: Hex;
  solver: Address;
  score: bigint;
};

export const verdictTypes = {
  Verdict: [
    { name: "bountyId", type: "bytes32" },
    { name: "submissionHash", type: "bytes32" },
    { name: "solver", type: "address" },
    { name: "score", type: "uint256" },
  ],
} as const;

export function verdictDomain(chainId: number, attestorSet: Address) {
  return { name: "DitoAttestorSet", version: "1", chainId, verifyingContract: attestorSet } as const;
}

export async function signVerdict(account: PrivateKeyAccount, chainId: number, attestorSet: Address, verdict: Verdict): Promise<Hex> {
  return account.signTypedData({ domain: verdictDomain(chainId, attestorSet), types: verdictTypes, primaryType: "Verdict", message: verdict });
}

export async function verdictSigner(chainId: number, attestorSet: Address, verdict: Verdict, signature: Hex): Promise<Address | null> {
  try {
    return getAddress(
      await recoverTypedDataAddress({
        domain: verdictDomain(chainId, attestorSet),
        types: verdictTypes,
        primaryType: "Verdict",
        message: verdict,
        signature,
      }),
    );
  } catch {
    return null;
  }
}

/** Builds the proof the AttestorSetVerifier expects: signatures sorted by signer address. */
export function encodeAttestorProof(input: {
  submissionHash: Hex;
  score: bigint;
  signatures: Array<{ signer: Address; signature: Hex }>;
}): Hex {
  const sorted = [...input.signatures].sort((a, b) => (BigInt(a.signer) < BigInt(b.signer) ? -1 : 1));
  return encodeAbiParameters(
    [{ type: "bytes32" }, { type: "uint256" }, { type: "bytes[]" }],
    [input.submissionHash, input.score, sorted.map((entry) => entry.signature)],
  );
}

export function explorerTx(network: Network, txHash: string): string {
  return `${networkInfo[network].chain.blockExplorers.default.url}/tx/${txHash}`;
}

export function explorerAddress(network: Network, address: string): string {
  const base = networkInfo[network].chain.blockExplorers.default.url;
  return network === "hedera-testnet" ? `${base}/contract/${address}` : `${base}/address/${address}`;
}
