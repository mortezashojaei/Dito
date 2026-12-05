import { readFile } from "node:fs/promises";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const key = process.env.SEPOLIA_PRIVATE_KEY;
const rpcUrl = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
if (!key) {
  console.error("Set SEPOLIA_PRIVATE_KEY to a funded Sepolia account.");
  process.exit(1);
}

const artifact = JSON.parse(
  await readFile(new URL("../../../packages/escrow/out/DitoEscrow.sol/DitoEscrow.json", import.meta.url), "utf8"),
);
const account = privateKeyToAccount(key);
const transport = http(rpcUrl);
const wallet = createWalletClient({ account, chain: sepolia, transport });
const client = createPublicClient({ chain: sepolia, transport });
const hash = await wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object });
const receipt = await client.waitForTransactionReceipt({ hash });
if (!receipt.contractAddress) {
  console.error(`Deployment ${hash} did not return a contract address.`);
  process.exit(1);
}
console.log(receipt.contractAddress);
