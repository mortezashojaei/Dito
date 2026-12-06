// Creates one wallet per specialist. Existing keys are kept; only missing ones are added.
import { readFile, writeFile } from "node:fs/promises";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const target = new URL("../.specialist-keys.json", import.meta.url);
const names = ["ROUTER_KEY", "SAT_KEY", "COLORING_KEY", "FACTOR_KEY", "BREAKER_KEY", "COMPRESSION_KEY", "HOOK_KEY", "PROVER_KEY", "COURIER_KEY", "QUEENS_KEY", "RIVAL_KEY", "AI_PROVER_KEY", "AI_AUDITOR_KEY"];
let keys = {};
try {
  keys = JSON.parse(await readFile(target, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
let added = 0;
for (const name of names) {
  if (!keys[name]) {
    keys[name] = generatePrivateKey();
    added += 1;
  }
}
if (added) await writeFile(target, JSON.stringify(keys, null, 2) + "\n", { mode: 0o600 });
for (const name of names) console.log(`${name}: ${privateKeyToAccount(keys[name]).address}`);
console.log(`${added} new key(s). Stored in apps/solver/.specialist-keys.json (owner-only). Back it up; never commit it.`);
