import { hederaTestnet, sepolia } from "@dito/chain";
import { DitoClient } from "@dito/client";
import { sha256Hex } from "@dito/verifiers";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { attestOnce, supportedRuntimes } from "./attest";
import type { ModuleContext } from "./types";

const key = process.env.ATTESTOR_PRIVATE_KEY;
if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error("Set ATTESTOR_PRIVATE_KEY to this attestor's signing key.");
  process.exit(1);
}
const apiUrl = process.env.API_URL ?? "http://localhost:5173";
const once = process.argv.includes("--once");
const forArg = process.argv.find((arg) => arg.startsWith("--for="));
const runForMs = forArg ? Number(forArg.slice("--for=".length)) * 1000 : null;
const intervalMs = Number(process.env.ATTESTOR_INTERVAL_MS ?? 15_000);
const client = new DitoClient(privateKeyToAccount(key as Hex), apiUrl);

const blobs = new Map<string, Uint8Array>();
const context: ModuleContext = {
  async blob(sha256) {
    const cached = blobs.get(sha256);
    if (cached) return cached;
    const bytes = await client.bytes(`/api/blobs/${sha256}`);
    if ((await sha256Hex(bytes)) !== sha256) throw new Error(`File ${sha256} does not match its hash.`);
    blobs.set(sha256, bytes);
    return bytes;
  },
  wasm: (verifierId) => client.bytes(`/api/verifiers/${verifierId}/wasm`),
  rpcUrl: (network) => (network === "sepolia" ? process.env.SEPOLIA_RPC_URL || sepolia.rpcUrls.default.http[0] : process.env.HEDERA_RPC_URL || hederaTestnet.rpcUrls.default.http[0]),
  leanBin: process.env.LEAN_BIN ?? "lean",
};

await client.registerAttestor({
  name: process.env.ATTESTOR_NAME ?? `Attestor ${client.account.address.slice(2, 8)}`,
  operator: process.env.ATTESTOR_OPERATOR ?? "independent",
  runtimes: supportedRuntimes,
});
console.log(`Attesting as ${client.account.address} against ${apiUrl}`);

async function tick() {
  try {
    const notes = await attestOnce(client, context, { checkChain: true });
    for (const note of notes) console.log(note);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  }
}

await tick();
if (!once) {
  const timer = setInterval(tick, intervalMs);
  // A bounded run suits schedulers such as GitHub Actions: catch follow-up work, then exit.
  if (runForMs) setTimeout(() => clearInterval(timer), runForMs);
}
