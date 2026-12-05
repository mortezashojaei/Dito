import { encodeBase64, textToBytes } from "@dito/verifier";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/worker/app";

const testEnv = env as typeof env & { DB: D1Database; TEST_MIGRATIONS: D1Migration[] };
const sample = textToBytes("Dito sample");
function offer(overrides: Record<string, unknown> = {}) {
  return { title: "Compress the sample archive", rewardAmount: "0.05", rewardNetwork: "sepolia",
    verifier: "compression", fileName: "sample.txt", fileBase64: encodeBase64(sample), targetBytes: 80,
    deadline: new Date(Date.now() + 86_400_000).toISOString(), ...overrides };
}
beforeEach(async () => {
  for (const table of ["payment_sessions", "events", "submissions", "attempts", "hosted_agents", "agents", "chain_receipts", "memory_escrow", "bounties", "d1_migrations"]) {
    await testEnv.DB.exec(`DROP TABLE IF EXISTS ${table}`);
  }
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});
function request(path: string, body?: unknown, token?: string, method = "POST") {
  return app.request(`https://dito.test/api/bounties${path}`, { method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, testEnv);
}
async function prepare(overrides: Record<string, unknown> = {}) {
  const response = await request("/checkout", offer(overrides));
  expect(response.status).toBe(201);
  return response.json<{ session: { id: string }; token: string }>();
}
async function listed() {
  const response = await request("", undefined, undefined, "GET");
  return (await response.json<{ bounties: Array<{ id: string; status: string }> }>()).bounties;
}

describe("pay and publish", () => {
  it("keeps checkout private until payment, then publishes an immutable bounty", async () => {
    const { session, token } = await prepare();
    expect(await listed()).toEqual([]);
    expect((await request(`/${session.id}`, undefined, undefined, "GET")).status).toBe(404);
    expect((await request(`/${session.id}/file`, undefined, undefined, "GET")).status).toBe(404);
    expect((await request(`/checkout/${session.id}`, undefined, undefined, "GET")).status).toBe(401);
    expect((await request(`/checkout/${session.id}`, undefined, token, "GET")).status).toBe(200);
    expect((await request("", { sessionId: session.id })).status).toBe(401);
    expect((await request("", { sessionId: session.id }, "wrong")).status).toBe(403);
    const created = await request("", { sessionId: session.id, title: "Tampered" }, token);
    expect(created.status).toBe(201);
    const { bounty } = await created.json<{ bounty: Record<string, unknown> }>();
    expect(bounty.status).toBe("funded");
    expect(bounty.title).toBe("Compress the sample archive");
    expect(bounty.fundTx).toBeTruthy();
    expect(bounty.requesterAddress).toBeTruthy();
    expect(bounty).not.toHaveProperty("editTokenHash");
    expect(await listed()).toEqual([expect.objectContaining({ id: session.id, status: "funded" })]);
    expect((await request(`/${session.id}`, offer({ title: "Changed" }), token, "PATCH")).status).toBe(404);
    expect((await request(`/${session.id}/publish`, {}, token)).status).toBe(404);
    expect((await request(`/${session.id}/funding`, {}, token)).status).toBe(404);
    const file = await request(`/${session.id}/file`, undefined, undefined, "GET");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(sample);
  });

  it("retries confirmation without another bounty, receipt, or publication event", async () => {
    const { session, token } = await prepare();
    const first = await request("", { sessionId: session.id }, token);
    expect(first.status).toBe(201);
    const retry = await request("", { sessionId: session.id }, token);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(await first.json());
    for (const table of ["bounties", "chain_receipts", "events", "memory_escrow"]) {
      expect(await testEnv.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).toEqual({ n: 1 });
    }
  });

  it("rejects invalid offers, old creation requests, and unavailable networks", async () => {
    expect((await request("", offer())).status).toBe(400);
    expect((await request("/checkout", offer({ rewardAmount: "0" }))).status).toBe(400);
    expect((await request("/checkout", offer({ rewardNetwork: "hedera-testnet" }))).status).toBe(503);
    expect(await listed()).toEqual([]);
  });

  it("hides historical unfunded rows without deleting them", async () => {
    // Seed an old row using the schema before the new funding constraint.
    await testEnv.DB.exec("DROP TRIGGER require_funded_bounty");
    const { session, token } = await prepare();
    await request("", { sessionId: session.id }, token);
    await testEnv.DB.prepare("UPDATE bounties SET status = 'draft', fund_tx = NULL WHERE id = ?").bind(session.id).run();
    expect(await listed()).toEqual([]);
    expect((await request(`/${session.id}`, undefined, undefined, "GET")).status).toBe(404);
    expect((await request(`/${session.id}/file`, undefined, undefined, "GET")).status).toBe(404);
    expect((await request("?status=draft", undefined, undefined, "GET")).status).toBe(400);
    expect(await testEnv.DB.prepare("SELECT COUNT(*) AS n FROM bounties").first()).toEqual({ n: 1 });
  });
});
