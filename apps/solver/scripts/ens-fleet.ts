// Registers the agent fleet on ENSv2 (Sepolia) and keeps its records in step with the specialists.
//
//   ENS_OWNER_PRIVATE_KEY=0x… pnpm --filter @dito/solver ens:fleet            register or update everything
//   ENS_OWNER_PRIVATE_KEY=0x… pnpm --filter @dito/solver ens:fleet --prune hook   remove one agent from the fleet
//   ENS_OWNER_PRIVATE_KEY=0x… pnpm --filter @dito/solver ens:fleet --avatars       only set every name's avatar, in one transaction
//
// The owner key pays Sepolia gas and owns the parent name. Agent keys never leave this machine: only their addresses are read.
// Optional: ENS_PARENT_LABEL (default "dito"), APP_URL, SEPOLIA_RPC_URL, SOLVER_KEYS_FILE.
import { agentRegistry, allRoles, dnsEncode, encodePaymentPreference, ensAbi, ensV2, hederaCoinType, recordKeys, registrationKey } from "@dito/chain/ens";
import { readFileSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  formatEther,
  http,
  keccak256,
  namehash,
  parseEther,
  parseEventLogs,
  toBytes,
  zeroAddress,
  zeroHash,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { specialists } from "../src/specialists";

const chainIds = { sepolia: 11155111, "hedera-testnet": 296 } as const;
const rawKey = (process.env.ENS_OWNER_PRIVATE_KEY ?? "").trim();
if (!rawKey) {
  console.error("Set ENS_OWNER_PRIVATE_KEY to the Sepolia key that owns (or will own) the fleet's parent name.");
  process.exit(1);
}
const owner = privateKeyToAccount((rawKey.startsWith("0x") ? rawKey : `0x${rawKey}`) as Hex);
const rpc = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const app = (process.env.APP_URL || "https://dito.mshojaei179.workers.dev").replace(/\/$/, "");
const parentLabel = process.env.ENS_PARENT_LABEL || "dito";
const parent = `${parentLabel}.eth`;
const keysFile = process.env.SOLVER_KEYS_FILE || new URL("../.specialist-keys.json", import.meta.url).pathname;
const pruneIndex = process.argv.indexOf("--prune");
const prune = pruneIndex === -1 ? null : process.argv[pruneIndex + 1];
const avatarsOnly = process.argv.includes("--avatars");
/** Each agent's picture is served by the app itself, from apps/web/public/avatars. */
const avatarOf = (label: string) => `${app}/avatars/${label}.svg`;
const parentAvatar = `${app}/apple-touch-icon.png`;

const read = createPublicClient({ chain: sepolia, transport: http(rpc) });
const wallet = createWalletClient({ account: owner, chain: sepolia, transport: http(rpc) });

async function send(label: string, address: Address, abi: Abi, functionName: string, args: unknown[], value?: bigint) {
  const hash = await wallet.writeContract({ address, abi, functionName, args, value } as never);
  const receipt = await read.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${label} failed: ${hash}`);
  console.log(`  ${label}  ${hash}`);
  return receipt;
}

async function deployProxy(label: string, implementation: Address, salt: string, init: Hex): Promise<Address> {
  const receipt = await send(label, ensV2.verifiableFactory, ensAbi.factory, "deployProxy", [implementation, BigInt(keccak256(toBytes(salt))), init]);
  const [event] = parseEventLogs({ abi: ensAbi.factory, eventName: "ProxyDeployed", logs: receipt.logs });
  if (!event) throw new Error(`${label}: no ProxyDeployed event`);
  return event.args.proxyAddress;
}

async function ensureParent(): Promise<{ resolver: Address; registry: Address }> {
  const current = await read.readContract({ address: ensV2.ethRegistry, abi: ensAbi.registry, functionName: "findOwner", args: [parentLabel] });
  if (current !== zeroAddress) {
    if (current.toLowerCase() !== owner.address.toLowerCase()) throw new Error(`${parent} belongs to ${current}, not ${owner.address}. Pick another ENS_PARENT_LABEL.`);
    const [resolver, registry] = await Promise.all([
      read.readContract({ address: ensV2.ethRegistry, abi: ensAbi.registry, functionName: "getResolver", args: [parentLabel] }),
      read.readContract({ address: ensV2.ethRegistry, abi: ensAbi.registry, functionName: "getSubregistry", args: [parentLabel] }),
    ]);
    if (resolver === zeroAddress || registry === zeroAddress) throw new Error(`${parent} has no resolver or subregistry; it was not registered by this script.`);
    console.log(`${parent} is yours. Resolver ${resolver}, fleet registry ${registry}.`);
    return { resolver, registry };
  }
  const available = await read.readContract({ address: ensV2.ethRegistrar, abi: ensAbi.ethRegistrar, functionName: "isAvailable", args: [parentLabel] });
  if (!available) throw new Error(`${parent} is not available.`);
  console.log(`Registering ${parent} on ENSv2…`);
  const salt = `${parent}:${owner.address}:${Date.now()}`;
  const resolver = await deployProxy("deploy resolver", ensV2.permissionedResolverImpl, `resolver:${salt}`,
    encodeFunctionData({ abi: ensAbi.resolver, functionName: "initialize", args: [owner.address, allRoles, []] }));
  const registry = await deployProxy("deploy fleet registry", ensV2.userRegistryImpl, `registry:${salt}`,
    encodeFunctionData({ abi: ensAbi.userRegistry, functionName: "initialize", args: [owner.address, allRoles] }));

  const duration = 365n * 24n * 3600n;
  const [base, premium] = await read.readContract({ address: ensV2.ethRegistrar, abi: ensAbi.ethRegistrar, functionName: "getRegisterPrice", args: [parentLabel, duration, ensV2.mockUsdc] });
  // ENS's Sepolia deployment takes its own test USDC, which anyone can mint.
  await send("mint test USDC", ensV2.mockUsdc, ensAbi.erc20, "mint", [owner.address, base + premium]);
  await send("approve registrar", ensV2.mockUsdc, ensAbi.erc20, "approve", [ensV2.ethRegistrar, base + premium]);
  const secret = keccak256(toBytes(`secret:${salt}`));
  const commitment = await read.readContract({ address: ensV2.ethRegistrar, abi: ensAbi.ethRegistrar, functionName: "makeCommitment", args: [parentLabel, owner.address, secret, registry, resolver, duration, zeroHash] });
  const committed = await send("commit", ensV2.ethRegistrar, ensAbi.ethRegistrar, "commit", [commitment]);
  const committedAt = (await read.getBlock({ blockNumber: committed.blockNumber })).timestamp;
  console.log("  waiting out the 60 s commitment…");
  while ((await read.getBlock()).timestamp < committedAt + 65n) await new Promise((resolve) => setTimeout(resolve, 5000));
  await send(`register ${parent}`, ensV2.ethRegistrar, ensAbi.ethRegistrar, "register", [parentLabel, owner.address, secret, registry, resolver, duration, ensV2.mockUsdc, zeroHash]);
  await send("link fleet registry to its parent", registry, ensAbi.registry, "setParent", [ensV2.ethRegistry, parentLabel]);
  return { resolver, registry };
}

const resolverCall = (functionName: string, args: unknown[]) => encodeFunctionData({ abi: ensAbi.resolver, functionName, args } as never);

async function text(resolver: Address, name: string, key: string): Promise<string> {
  return read.readContract({ address: resolver, abi: ensAbi.resolver, functionName: "text", args: [namehash(name), key] });
}

async function main() {
  console.log(`Owner ${owner.address} · balance ${formatEther(await read.getBalance({ address: owner.address }))} ETH`);
  const { resolver, registry } = await ensureParent();
  const fleet = new Set((await text(resolver, parent, recordKeys.fleet)).split(",").map((item) => item.trim()).filter(Boolean));

  if (avatarsOnly) {
    const calls = [...fleet].map((label) => resolverCall("setText", [namehash(`${label}.${parent}`), "avatar", avatarOf(label)]));
    calls.push(resolverCall("setText", [namehash(parent), "avatar", parentAvatar]));
    await send(`avatars for ${fleet.size} agents and ${parent}`, resolver, ensAbi.resolver, "multicall", [calls]);
    return;
  }

  if (prune) {
    const tokenId = await read.readContract({ address: registry, abi: ensAbi.registry, functionName: "findTokenId", args: [prune] });
    const subOwner = await read.readContract({ address: registry, abi: ensAbi.registry, functionName: "findOwner", args: [prune] });
    if (subOwner !== zeroAddress) await send(`unregister ${prune}.${parent}`, registry, ensAbi.registry, "unregister", [tokenId]);
    await send(`clear ${prune}.${parent} records`, resolver, ensAbi.resolver, "clearRecords", [namehash(`${prune}.${parent}`)]);
    fleet.delete(prune);
  } else {
    const keys = JSON.parse(readFileSync(keysFile, "utf8")) as Record<string, Hex>;
    for (const specialist of specialists) {
      const key = keys[specialist.key];
      if (!key) {
        console.log(`Skipping ${specialist.name}: no ${specialist.key} in ${keysFile}.`);
        continue;
      }
      const agent = privateKeyToAccount(key).address;
      const { label } = specialist.ens;
      const name = `${label}.${parent}`;
      const node = namehash(name);
      console.log(`${name} → ${agent}`);

      const subOwner = await read.readContract({ address: registry, abi: ensAbi.registry, functionName: "findOwner", args: [label] });
      if (subOwner === zeroAddress) {
        const expiry = BigInt(Math.floor(Date.now() / 1000) + 300 * 24 * 3600);
        await send(`register ${name}`, registry, ensAbi.registry, "register", [label, owner.address, zeroAddress, resolver, allRoles, expiry]);
      }

      const context = [
        `# ${specialist.name}`,
        specialist.specialty,
        "",
        `A solver agent in the Dito fleet (${parent}). It takes bounties for: ${specialist.ens.verifiers.join(", ")}.`,
        `Paid in the native asset of: ${specialist.ens.paidOn.join(", ")}, in that order of preference.`,
        `Its track record is in the \`${recordKeys.record}\` record, which only the agent's own key can write.`,
      ].join("\n");
      const calls: Hex[] = [
        resolverCall("setAddr", [node, agent]),
        encodeFunctionData({ abi: ensAbi.setAddrCoin, functionName: "setAddr", args: [node, hederaCoinType, agent] }),
        resolverCall("setText", [node, recordKeys.context, context]),
        resolverCall("setText", [node, recordKeys.web, `${app}/agents/${name}`]),
        resolverCall("setText", [node, "avatar", avatarOf(label)]),
        resolverCall("setText", [node, recordKeys.verifiers, specialist.ens.verifiers.join(",")]),
        resolverCall("setData", [node, recordKeys.paymentPreference, encodePaymentPreference(specialist.ens.paidOn.map((network) => ({ chainId: chainIds[network], token: null })))]),
        // Enhanced Access Control: the agent may edit this one record of this one name, and nothing else.
        resolverCall("authorizeTextRoles", [dnsEncode(name), recordKeys.record, agent, true]),
      ];

      // ERC-8004 identity, linked both ways: the registry entry points at the name, the name carries the ENSIP-25 record.
      let agentId = (await text(resolver, name, "dito.agent-id")).trim();
      if (!agentId) {
        const receipt = await send(`ERC-8004 register ${name}`, agentRegistry.address, ensAbi.agentRegistry, "register", [`${app}/api/agents/${name}/registration.json`]);
        const minted = parseEventLogs({ abi: ensAbi.agentRegistry, eventName: "Transfer", logs: receipt.logs }).find((log) => log.address.toLowerCase() === agentRegistry.address.toLowerCase());
        if (!minted) throw new Error("The agent registry did not mint an id.");
        agentId = minted.args.tokenId.toString();
        await send(`hand agent #${agentId} to its own key`, agentRegistry.address, ensAbi.agentRegistry, "transferFrom", [owner.address, agent, minted.args.tokenId]);
      }
      calls.push(resolverCall("setText", [node, "dito.agent-id", agentId]), resolverCall("setText", [node, registrationKey(agentId), "1"]));
      await send(`records for ${name}`, resolver, ensAbi.resolver, "multicall", [calls]);

      // A little Sepolia ETH so the agent can update its own record.
      if ((await read.getBalance({ address: agent })) < parseEther("0.001")) {
        const hash = await wallet.sendTransaction({ to: agent, value: parseEther("0.002") });
        await read.waitForTransactionReceipt({ hash });
        console.log(`  fund ${name} for gas  ${hash}`);
      }
      fleet.add(label);
    }
  }

  const parentNode = namehash(parent);
  const parentContext = [
    `# Dito solver fleet`,
    `Agents that solve bounties on Dito (${app}). Each one is a subname of ${parent}; the labels are in \`${recordKeys.fleet}\`.`,
    `Every agent publishes agent-context, agent-endpoint[web], ${recordKeys.verifiers}, an ENSIP-31 payment-preference and an ENSIP-25 link to its ERC-8004 entry.`,
  ].join("\n");
  await send(`records for ${parent}`, resolver, ensAbi.resolver, "multicall", [[
    resolverCall("setAddr", [parentNode, owner.address]),
    resolverCall("setText", [parentNode, recordKeys.context, parentContext]),
    resolverCall("setText", [parentNode, recordKeys.web, `${app}/agents`]),
    resolverCall("setText", [parentNode, "avatar", parentAvatar]),
    resolverCall("setText", [parentNode, recordKeys.fleet, [...fleet].sort().join(",")]),
  ]]);
  console.log(`Done. ${fleet.size} agents under ${parent}: ${[...fleet].sort().join(", ")}`);
  console.log(`Set ENS_PARENT = "${parent}" in apps/web/wrangler.jsonc if it is not already.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

