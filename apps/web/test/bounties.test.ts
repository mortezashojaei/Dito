import { encodeBase64, textToBytes } from "@dito/verifier";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/worker/app";

const testEnv = env as typeof env & { DB: D1Database; TEST_MIGRATIONS: D1Migration[] };

const sample = textToBytes("Dito sample");

function draft(overrides: Record<string, unknown> = {}) {
  return {
    title: "Compress the sample archive",
    rewardAmount: "0.05",
    rewardNetwork: "sepolia",
    verifier: "compression",
    fileName: "sample.txt",
    fileBase64: encodeBase64(sample),
    targetBytes: 80,
    deadline: new Date(Date.now() + 86_400_000).toISOString(),
    ...overrides,
  };
}

beforeEach(async () => {
  await testEnv.DB.exec("DROP TABLE IF EXISTS events");
  await testEnv.DB.exec("DROP TABLE IF EXISTS submissions");
  await testEnv.DB.exec("DROP TABLE IF EXISTS attempts");
  await testEnv.DB.exec("DROP TABLE IF EXISTS hosted_agents");
  await testEnv.DB.exec("DROP TABLE IF EXISTS agents");
  await testEnv.DB.exec("DROP TABLE IF EXISTS chain_receipts");
  await testEnv.DB.exec("DROP TABLE IF EXISTS memory_escrow");
  await testEnv.DB.exec("DROP TABLE IF EXISTS bounties");
  await testEnv.DB.exec("DROP TABLE IF EXISTS d1_migrations");
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});

describe("bounty drafts", () => {
  it("saves a draft, lists it, and reads it back without the edit token", async () => {
    const created = await postDraft();
    expect(created.status).toBe(201);
    const body = await created.json<{ bounty: Record<string, unknown>; editToken: string }>();
    expect(body.bounty.status).toBe("draft");
    expect(body.bounty).not.toHaveProperty("editToken");
    expect(body.bounty).not.toHaveProperty("edit_token_hash");
    expect(typeof body.editToken).toBe("string");

    const listed = await app.request("https://dito.test/api/bounties", {}, testEnv);
    const listBody = await listed.json<{ bounties: Array<{ id: string }> }>();
    expect(listBody.bounties.map((bounty) => bounty.id)).toContain(body.bounty.id);

    const detail = await app.request(`https://dito.test/api/bounties/${body.bounty.id}`, {}, testEnv);
    expect(detail.status).toBe(200);
    const detailBody = await detail.json<{ bounty: { title: string } }>();
    expect(detailBody.bounty.title).toBe("Compress the sample archive");
    expect(detail.headers.get("cache-control")).toBe("no-store");
  });

  it("edits a draft with its token and rejects a missing or wrong token", async () => {
    const created = await postDraft();
    const { bounty, editToken } = await created.json<{ bounty: { id: string; createdAt: string }; editToken: string }>();

    const missing = await patchDraft(bounty.id, { title: "Stolen" });
    expect(missing.status).toBe(401);

    const wrong = await patchDraft(bounty.id, { title: "Stolen" }, "not-the-token");
    expect(wrong.status).toBe(403);

    const updated = await patchDraft(bounty.id, { title: "Compress it further", fileBase64: undefined }, editToken);
    expect(updated.status).toBe(200);
    const updatedBody = await updated.json<{ bounty: { title: string; createdAt: string; status: string } }>();
    expect(updatedBody.bounty.title).toBe("Compress it further");
    expect(updatedBody.bounty.createdAt).toBe(bounty.createdAt);
    expect(updatedBody.bounty.status).toBe("draft");

    const detail = await app.request(`https://dito.test/api/bounties/${bounty.id}`, {}, testEnv);
    const detailBody = await detail.json<{ bounty: { title: string } }>();
    expect(detailBody.bounty.title).toBe("Compress it further");

    const file = await app.request(`https://dito.test/api/bounties/${bounty.id}/file`, {}, testEnv);
    expect(file.status).toBe(200);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(sample);
    expect(file.headers.get("content-disposition")).toContain("sample.txt");
  });

  it("rejects an invalid draft and an unknown bounty", async () => {
    const invalid = await postDraft({ title: "  ", rewardAmount: "0" });
    expect(invalid.status).toBe(400);
    const invalidBody = await invalid.json<{ fields: Record<string, string> }>();
    expect(invalidBody.fields.title).toBeTruthy();
    expect(invalidBody.fields.rewardAmount).toBeTruthy();

    const missing = await app.request("https://dito.test/api/bounties/missing", {}, testEnv);
    expect(missing.status).toBe(404);

    const health = await app.request("https://dito.test/api/health", {}, testEnv);
    expect(await health.json()).toEqual({ ok: true });
  });
});

function postDraft(overrides?: Record<string, unknown>): Promise<Response> {
  return app.request(
    "https://dito.test/api/bounties",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(draft(overrides)),
    },
    testEnv,
  );
}

function patchDraft(id: string, overrides: Record<string, unknown>, token?: string): Promise<Response> {
  const headers = new Headers({ "content-type": "application/json" });
  if (token) headers.set("authorization", `Bearer ${token}`);
  return app.request(
    `https://dito.test/api/bounties/${id}`,
    { method: "PATCH", headers, body: JSON.stringify(draft(overrides)) },
    testEnv,
  );
}
