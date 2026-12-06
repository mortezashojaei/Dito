import { hederaTestnet, sepolia } from "@dito/chain";
import { DitoClient } from "@dito/client";
import { sha256Hex } from "@dito/verifiers";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { checkOnce } from "./check";
import type { ModuleContext } from "./types";

// The machine's key: MACHINE_PRIVATE_KEY if set, otherwise apps/machine/.machine-key, created on first run.
const keyFile = new URL("../.machine-key", import.meta.url);
function loadKey(): Hex {
  const fromEnv = process.env.MACHINE_PRIVATE_KEY;
  if (fromEnv) return fromEnv as Hex;
  if (existsSync(keyFile)) return readFileSync(keyFile, "utf8").trim() as Hex;
  const created = generatePrivateKey();
  writeFileSync(keyFile, created + "\n", { mode: 0o600 });
  chmodSync(keyFile, 0o600);
  console.log("Created a new machine key in apps/machine/.machine-key. Back it up; never commit it.");
  return created;
}
const key = loadKey();
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error("The machine key must be a 32-byte hex private key.");
  process.exit(1);
}

const apiUrl = process.env.API_URL ?? "http://localhost:5173";
const once = process.argv.includes("--once");
const intervalMs = Number(process.env.MACHINE_INTERVAL_MS ?? 10_000);
const client = new DitoClient(privateKeyToAccount(key), apiUrl);
const self = client.account.address;

// Local mode adopts any machine. Production pins one address, so check it is this key before starting.
const [machine, config] = await Promise.all([client.machine(), client.config()]);
if (config.chainMode === "live" && !machine.address) {
  console.error(`${apiUrl} has no verification machine configured. Set MACHINE_ADDRESS=${self} in apps/web/wrangler.jsonc and deploy.`);
  process.exit(1);
}
if (config.chainMode === "live" && machine.address && machine.address.toLowerCase() !== self.toLowerCase()) {
  console.error(`${apiUrl} expects the machine ${machine.address}, but this key is ${self}. Use that machine's key, or set MACHINE_ADDRESS=${self} in apps/web/wrangler.jsonc and deploy.`);
  process.exit(1);
}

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

console.log(`Dito verification machine ${self} checking work at ${apiUrl}`);

async function tick() {
  try {
    const notes = await checkOnce(client, context, { checkChain: true });
    for (const note of notes) console.log(note);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  }
}

await tick();
if (!once) setInterval(tick, intervalMs);
