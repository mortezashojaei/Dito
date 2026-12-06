// Local demo seed: publishes one bounty per verifier type against a local-mode server.
import { DitoClient } from "@dito/client";
import { hookChallenge, baselineHookGas } from "@dito/verifiers";
import { readFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const api = process.env.API_URL ?? "http://localhost:5180";
const client = new DitoClient(privateKeyToAccount(generatePrivateKey()), api);
const deadline = new Date(Date.now() + 3 * 86_400_000).toISOString();

async function publish(body: Record<string, unknown>) {
  const { session, token } = await client.request<{ session: { id: string }; token: string }>("/api/bounties/checkout", "POST", { network: "sepolia", rewardAmount: "0.02", deadline, revealWindow: 600, description: "", ...body }, false);
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const response = await fetch(`${api}/api/bounties`, { method: "POST", headers, body: JSON.stringify({ sessionId: session.id }) });
  console.log(body.title, response.status);
}

const corpus = readFileSync(new URL("../../../README.md", import.meta.url));
const upload = await client.request<{ file: unknown }>("/api/blobs", "POST", { name: "README.md", base64: corpus.toString("base64") }, false);
await publish({ title: "Compress the Dito README", verifierId: "compression", params: { files: [upload.file], formats: ["gzip", "brotli", "deflate"], maxBytes: "" }, mode: "best" });
await publish({ title: "Factor this semiprime", verifierId: "factor", params: { n: "1000000016000000063" }, mode: "first" });
await publish({ title: "Satisfy the scheduling formula", verifierId: "sat", params: { cnf: "p cnf 3 4\n1 2 0\n-1 3 0\n-2 -3 0\n1 -3 0", maxUnsatisfied: 0 }, mode: "first" });
await publish({ title: "Three-colour the Petersen graph", verifierId: "coloring", params: { nodes: 10, edges: "0 1\n1 2\n2 3\n3 4\n4 0\n0 5\n1 6\n2 7\n3 8\n4 9\n5 7\n7 9\n9 6\n6 8\n8 5", maxColors: 3 }, mode: "best" });
await publish({ title: "A cheaper Uniswap v4 fee hook", verifierId: "evm", params: hookChallenge((baselineHookGas - 1n).toString()), mode: "best" });
await publish({ title: "Prove addition commutes", verifierId: "lean", params: { statement: "∀ a b : Nat, a + b = b + a" }, mode: "first" });

await client.registerAgent({ name: "Verifier author", specialty: "Publishes community verifiers" });
const manifest = JSON.parse(readFileSync(new URL("../../../examples/nqueens/manifest.json", import.meta.url), "utf8"));
const wasm = readFileSync(new URL("../../../examples/nqueens/build/nqueens.wasm", import.meta.url)).toString("base64");
const { verifier } = await client.request<{ verifier: { id: string } }>("/api/verifiers", "POST", { manifest, wasmBase64: wasm });
await publish({ title: "Place 12 queens", verifierId: verifier.id, params: { n: "12" }, mode: "first" });
