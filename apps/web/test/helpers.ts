import { agentRegisterMessage, agentRequestMessage, sha256Hex } from "@dito/model";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import type { PrivateKeyAccount } from "viem/accounts";
import { app } from "../src/worker/app";
import type { Env } from "../src/worker/env";

export const testEnv = env as typeof env & Env & { TEST_MIGRATIONS: D1Migration[] };

export async function resetDatabase(): Promise<void> {
  const { results } = await testEnv.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%'").all<{ name: string }>();
  for (const { name } of results) await testEnv.DB.exec(`DROP TABLE IF EXISTS ${name}`);
  await testEnv.DB.exec("DROP TRIGGER IF EXISTS require_funded_bounty");
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
}

export function request(path: string, init: RequestInit = {}, bindings: Env = testEnv) {
  return app.request(`https://dito.test${path}`, init, bindings);
}

export function postJson(path: string, body: unknown, headers: Record<string, string> = {}, bindings: Env = testEnv) {
  return request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }, bindings);
}

export async function signedPost(account: PrivateKeyAccount, path: string, body: unknown) {
  const raw = JSON.stringify(body);
  const timestamp = String(Date.now());
  const bodyHash = await sha256Hex(new TextEncoder().encode(raw));
  const signature = await account.signMessage({ message: agentRequestMessage({ address: account.address, timestamp, method: "POST", path, bodyHash }) });
  return request(path, {
    method: "POST",
    headers: { "content-type": "application/json", "dito-address": account.address, "dito-timestamp": timestamp, "dito-signature": signature },
    body: raw,
  });
}

export async function registerAgent(account: PrivateKeyAccount, name: string) {
  const signature = await account.signMessage({ message: agentRegisterMessage(account.address, name, "testing") });
  const response = await postJson("/api/agents", { address: account.address, name, specialty: "testing", signature });
  if (response.status !== 200) throw new Error(await response.text());
}

export async function signedGet(account: PrivateKeyAccount, path: string, bindings: Env = testEnv) {
  const timestamp = String(Date.now());
  const bodyHash = await sha256Hex(new Uint8Array());
  const signature = await account.signMessage({ message: agentRequestMessage({ address: account.address, timestamp, method: "GET", path, bodyHash }) });
  return request(path, { headers: { "dito-address": account.address, "dito-timestamp": timestamp, "dito-signature": signature } }, bindings);
}

export function inAnHour(): string {
  return new Date(Date.now() + 3600_000).toISOString();
}

export async function publish(input: Record<string, unknown>) {
  const response = await postJson("/api/bounties/checkout", { network: "sepolia", rewardAmount: "0.01", deadline: inAnHour(), revealWindow: 0, ...input });
  const created = await response.json<{ session: { id: string; bountyId: string }; token: string; error?: string; fields?: unknown }>();
  if (response.status !== 201) throw new Error(JSON.stringify(created));
  const confirmed = await postJson("/api/bounties", { sessionId: created.session.id }, { authorization: `Bearer ${created.token}` });
  if (confirmed.status !== 201) throw new Error(await confirmed.text());
  return { id: created.session.bountyId, token: created.token };
}
