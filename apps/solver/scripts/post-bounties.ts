// Posts the showcase bounties on the live site: checkout, fund the escrow from the requester wallet, publish.
// Keys come from apps/web/.requester.env (git-ignored): SEPOLIA_KEY=0x… and HEDERA_KEY=0x…
// Usage: pnpm --filter @dito/solver post:bounties [--only 1,3] [--dry]
import { escrowAbi, modeIndex, rewardWei } from "@dito/chain";
import type { CheckoutSession } from "@dito/model";
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet, sepolia } from "viem/chains";

const api = process.env.API_URL ?? "https://dito.mshojaei179.workers.dev";
const dry = process.argv.includes("--dry");
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1]!.split(",").map(Number) : null;

const env = Object.fromEntries(
  readFileSync(new URL("../../web/.requester.env", import.meta.url), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => [line.slice(0, line.indexOf("=")).trim(), line.slice(line.indexOf("=") + 1).trim()]),
);

const chains = {
  sepolia: { chain: sepolia, rpc: process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com", key: env.SEPOLIA_KEY },
  "hedera-testnet": { chain: hederaTestnet, rpc: process.env.HEDERA_RPC_URL ?? "https://testnet.hashio.io/api", key: env.HEDERA_KEY },
} as const;
type Net = keyof typeof chains;

const deadline = new Date(Date.now() + 2 * 86_400_000).toISOString();

async function json<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${api}${path}`, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  const body = (await response.json()) as T & { error?: string; fields?: unknown };
  if (!response.ok) throw new Error(`${path} ${response.status}: ${body.error ?? ""} ${body.fields ? JSON.stringify(body.fields) : ""}`);
  return body;
}

async function uploadReadme() {
  const corpus = readFileSync(new URL("../../../README.md", import.meta.url));
  return (await json<{ file: unknown }>("/api/blobs", { method: "POST", body: JSON.stringify({ name: "README.md", base64: corpus.toString("base64") }) })).file;
}

type Bounty = { network: Net; rewardAmount: string; title: string; description: string; verifierId: string; params: unknown; mode: "first" | "best" };

async function bounties(): Promise<Bounty[]> {
  return [
    {
      network: "sepolia", rewardAmount: "0.0005", mode: "first", verifierId: "lean",
      title: "Odd numbers sum to a square",
      description: "Prove that the first n odd numbers add up to n². Lean 4 core only, no Mathlib.",
      params: { statement: "∀ n : Nat, ((List.range n).map (fun i => 2 * i + 1)).sum = n * n" },
    },
    {
      network: "sepolia", rewardAmount: "0.0005", mode: "first", verifierId: "lean",
      title: "Square of a sum",
      description: "Expand (a + b)² without the ring tactic. Lean 4 core only.",
      params: { statement: "∀ a b : Nat, (a + b) * (a + b) = a * a + 2 * a * b + b * b" },
    },
    {
      network: "sepolia", rewardAmount: "0.0005", mode: "best", verifierId: "compression",
      title: "Compress the Dito README",
      description: "Smallest total size wins at the deadline. Any of gzip, brotli or deflate.",
      params: { files: [await uploadReadme()], formats: ["gzip", "brotli", "deflate"], maxBytes: "" },
    },
    {
      network: "sepolia", rewardAmount: "0.0003", mode: "first", verifierId: "sat",
      title: "Satisfy the scheduling formula",
      description: "Any assignment that satisfies every clause. The checker contract decides on chain.",
      params: { cnf: "p cnf 5 7\n1 2 0\n-1 3 0\n-2 -3 0\n1 -3 0\n4 5 0\n-4 -5 0\n3 4 0", maxUnsatisfied: 0 },
    },
    {
      network: "hedera-testnet", rewardAmount: "1", mode: "first", verifierId: "coloring",
      title: "Three-colour the Petersen graph",
      description: "No edge may join two nodes of one colour, using at most three colours. Checked by a contract on Hedera.",
      params: { nodes: 10, edges: "0 1\n1 2\n2 3\n3 4\n4 0\n0 5\n1 6\n2 7\n3 8\n4 9\n5 7\n7 9\n9 6\n6 8\n8 5", maxColors: 3 },
    },
    {
      network: "hedera-testnet", rewardAmount: "1", mode: "first", verifierId: "lean",
      title: "Appending lists adds their lengths",
      description: "A Lean proof, checked by the Dito verification machine and paid in HBAR.",
      params: { statement: "∀ xs ys : List Nat, (xs ++ ys).length = xs.length + ys.length" },
    },
  ];
}

async function post(bounty: Bounty) {
  const net = chains[bounty.network];
  if (!net.key) throw new Error(`Set ${bounty.network === "sepolia" ? "SEPOLIA_KEY" : "HEDERA_KEY"} in apps/web/.requester.env`);
  const account = privateKeyToAccount((net.key.startsWith("0x") ? net.key : `0x${net.key}`) as Hex);
  const { session, token } = await json<{ session: CheckoutSession; token: string }>("/api/bounties/checkout", {
    method: "POST",
    body: JSON.stringify({ ...bounty, deadline, revealWindow: 600 }),
  });
  if (dry) return console.log(`checkout ok  ${bounty.title}`);

  const wallet = createWalletClient({ account, chain: net.chain, transport: http(net.rpc) });
  const reader = createPublicClient({ chain: net.chain, transport: http(net.rpc) });
  const hash = await wallet.sendTransaction({
    to: session.escrowAddress as Hex,
    value: rewardWei(session.rewardAmount),
    data: encodeFunctionData({
      abi: escrowAbi,
      functionName: "fund",
      args: [session.bountyKey as Hex, session.verifierAddress as Hex, session.specHash as Hex, BigInt(session.deadlineSeconds), session.revealWindow, modeIndex[session.mode], session.commitRequired],
    }),
  });
  const receipt = await reader.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error(`Funding reverted: ${hash}`);

  // The server reads the funding back from chain; give a slow RPC a few tries.
  for (let attempt = 0; ; attempt++) {
    try {
      const { bounty: published } = await json<{ bounty: { id: string } }>("/api/bounties", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ sessionId: session.id, txHash: hash }),
      });
      return console.log(`posted  ${bounty.title}  ${api}/bounties/${published.id}  tx ${hash}`);
    } catch (error) {
      if (attempt >= 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

const all = await bounties();
for (const [index, bounty] of all.entries()) {
  if (only && !only.includes(index + 1)) continue;
  try {
    await post(bounty);
  } catch (error) {
    console.error(`failed  ${bounty.title}: ${error instanceof Error ? error.message : error}`);
  }
}
