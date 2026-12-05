import {
  defineChain,
  getAddress,
  keccak256,
  parseEther,
  recoverTypedDataAddress,
  toBytes,
  type Address,
  type Hex,
  type PrivateKeyAccount,
} from "viem";
import { escrowAbi } from "./escrow";

export { escrowAbi };

export const sepolia = {
  chainId: 11155111,
  name: "Sepolia",
  rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
} as const;

/** ENSIP-11 coin type for the Hedera testnet EVM chain. */
export const hederaEnsCoinType = 0x80000000 | 296;

export function rewardAddress(input: {
  ensName: string | null;
  signedAddress: Address;
  resolvedAddress: Address | null;
}): Address | null {
  if (!input.ensName) return input.signedAddress;
  return input.resolvedAddress;
}

export const hederaTestnet = defineChain({
  id: 296,
  name: "Hedera Testnet",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: ["https://testnet.hashio.io/api"] } },
  blockExplorers: { default: { name: "HashScan", url: "https://hashscan.io/testnet" } },
});

export const memoryChainId = 31337;

export const claimTypes = {
  Claim: [
    { name: "bountyId", type: "bytes32" },
    { name: "submissionId", type: "bytes32" },
    { name: "solver", type: "address" },
  ],
} as const;

export type ClaimMessage = {
  bountyId: Hex;
  submissionId: Hex;
  solver: Address;
};

export function bountyKey(id: string): Hex {
  return keccak256(toBytes(id));
}

export function submissionKey(artifact: Uint8Array): Hex {
  return keccak256(artifact);
}

export function rewardWei(amount: string): bigint {
  return parseEther(amount);
}

export function deadlineSeconds(iso: string): number {
  return Math.floor(Date.parse(iso) / 1000);
}

export function claimDomain(chainId: number, verifyingContract: Address) {
  return {
    name: "DitoEscrow",
    version: "1",
    chainId,
    verifyingContract,
  } as const;
}

export async function signClaim(
  account: PrivateKeyAccount,
  chainId: number,
  escrow: Address,
  message: ClaimMessage,
): Promise<Hex> {
  return account.signTypedData({
    domain: claimDomain(chainId, escrow),
    types: claimTypes,
    primaryType: "Claim",
    message,
  });
}

export async function approvalMatches(input: {
  chainId: number;
  escrowAddress: Address;
  verifierAddress: Address;
  message: ClaimMessage;
  signature: Hex;
}): Promise<boolean> {
  try {
    const recovered = await recoverTypedDataAddress({
      domain: claimDomain(input.chainId, input.escrowAddress),
      types: claimTypes,
      primaryType: "Claim",
      message: input.message,
      signature: input.signature,
    });
    return recovered.toLowerCase() === getAddress(input.verifierAddress).toLowerCase();
  } catch {
    return false;
  }
}
