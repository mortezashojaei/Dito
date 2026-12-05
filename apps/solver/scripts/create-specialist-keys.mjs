import { writeFile, readFile } from "node:fs/promises";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const target = new URL("../.specialist-keys.json", import.meta.url);
const names = ["COMPRESSION_SEARCH_KEY", "HOOK_ASSEMBLY_KEY", "HOOK_PACKED_KEY", "SWAP_SIMULATED_KEY"];
let keys;
try {
  keys = JSON.parse(await readFile(target, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  keys = Object.fromEntries(names.map((name) => [name, generatePrivateKey()]));
  await writeFile(target, JSON.stringify(keys, null, 2) + "\n", { mode: 0o600, flag: "wx" });
}
for (const name of names) {
  if (!keys[name]) throw new Error(`Missing ${name}; refusing to replace existing keys.`);
  console.log(`${name}: ${privateKeyToAccount(keys[name]).address}`);
}
console.log("Keys are stored in apps/solver/.specialist-keys.json (owner-only permissions). Keep this file backed up; never commit it.");
