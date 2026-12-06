// Deploys the escrow, the attestor-set verifier, every checker and the LeakyToken demo target to one network,
// then records the addresses in packages/chain/src/deployments.json. Nothing here is owned or upgradable.
//
//   NETWORK=sepolia DEPLOYER_PRIVATE_KEY=0x… node packages/contracts/script/deploy.mjs
//   NETWORK=hedera-testnet DEPLOYER_PRIVATE_KEY=0x… node packages/contracts/script/deploy.mjs
import { readFile, writeFile } from "node:fs/promises";
import { createPublicClient, createWalletClient, defineChain, formatEther, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const hederaTestnet = defineChain({
  id: 296,
  name: "Hedera Testnet",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: ["https://testnet.hashio.io/api"] } },
});

const network = process.env.NETWORK === "hedera-testnet" ? "hedera-testnet" : "sepolia";
const chain = network === "hedera-testnet" ? hederaTestnet : sepolia;
const rpcUrl = network === "hedera-testnet" ? process.env.HEDERA_RPC_URL || hederaTestnet.rpcUrls.default.http[0] : process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const key = process.env.DEPLOYER_PRIVATE_KEY;
if (!key) {
  console.error(`Set DEPLOYER_PRIVATE_KEY to an account funded on ${network}.`);
  process.exit(1);
}

const out = new URL("../out/", import.meta.url);
async function artifact(file, name) {
  return JSON.parse(await readFile(new URL(`${file}/${name}.json`, out), "utf8"));
}

const account = privateKeyToAccount(key);
const transport = http(rpcUrl);
const wallet = createWalletClient({ account, chain, transport });
const client = createPublicClient({ chain, transport });
console.error(`${account.address} has ${formatEther(await client.getBalance({ address: account.address }))} ${chain.nativeCurrency.symbol} on ${network}`);

async function deploy(file, name) {
  const { abi, bytecode } = await artifact(file, name);
  const hash = await wallet.deployContract({ abi, bytecode: bytecode.object, gas: network === "hedera-testnet" ? 4_000_000n : undefined });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`${name} did not deploy (${hash}).`);
  console.error(`${name}: ${receipt.contractAddress}`);
  return receipt.contractAddress;
}

const deployment = {
  escrow: await deploy("DitoEscrow.sol", "DitoEscrow"),
  attestorSet: await deploy("AttestorSetVerifier.sol", "AttestorSetVerifier"),
  checkers: {
    factor: await deploy("FactorChecker.sol", "FactorChecker"),
    tour: await deploy("TourChecker.sol", "TourChecker"),
    sat: await deploy("SatChecker.sol", "SatChecker"),
    coloring: await deploy("ColoringChecker.sol", "ColoringChecker"),
    break: await deploy("BreakChecker.sol", "BreakChecker"),
  },
  examples: { leakyToken: await deploy("LeakyToken.sol", "LeakyToken") },
  deployedAt: new Date().toISOString(),
};

const target = new URL("../../chain/src/deployments.json", import.meta.url);
const all = JSON.parse(await readFile(target, "utf8"));
all[network] = deployment;
await writeFile(target, `${JSON.stringify(all, null, 2)}\n`);
console.log(JSON.stringify(deployment, null, 2));
console.error(`Recorded in packages/chain/src/deployments.json. Commit it so the app and agents use these contracts.`);
