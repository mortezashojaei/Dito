import { readFile } from "node:fs/promises";
import { createPublicClient, createWalletClient, defineChain, formatEther, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const hederaTestnet = defineChain({
  id: 296,
  name: "Hedera Testnet",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: ["https://testnet.hashio.io/api"] } },
});

const network = process.env.NETWORK === "hedera" ? "hedera" : "sepolia";
const chain = network === "hedera" ? hederaTestnet : sepolia;
const key = network === "hedera" ? process.env.HEDERA_PRIVATE_KEY : process.env.SEPOLIA_PRIVATE_KEY;
const rpcUrl =
  network === "hedera"
    ? (process.env.HEDERA_RPC_URL ?? hederaTestnet.rpcUrls.default.http[0])
    : (process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com");
if (!key) {
  console.error(network === "hedera" ? "Set HEDERA_PRIVATE_KEY to a funded Hedera testnet account." : "Set SEPOLIA_PRIVATE_KEY to a funded Sepolia account.");
  process.exit(1);
}

const artifact = JSON.parse(
  await readFile(new URL("../../../packages/escrow/out/DitoEscrow.sol/DitoEscrow.json", import.meta.url), "utf8"),
);
const account = privateKeyToAccount(key);
const transport = http(rpcUrl);
const wallet = createWalletClient({ account, chain, transport });
const client = createPublicClient({ chain, transport });
const balance = await client.getBalance({ address: account.address });
console.error(`${account.address} has ${formatEther(balance)} ${chain.nativeCurrency.symbol}`);
const hash = await wallet.deployContract({
  abi: artifact.abi,
  bytecode: artifact.bytecode.object,
  gas: 4_000_000n,
});
const receipt = await client.waitForTransactionReceipt({ hash });
if (!receipt.contractAddress || receipt.status !== "success") {
  console.error(`Deployment ${hash} did not return a contract address.`);
  process.exit(1);
}
console.log(receipt.contractAddress);
