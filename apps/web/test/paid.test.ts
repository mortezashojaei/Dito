import { bountyKey } from "@dito/chain";
import { agentRegisterMessage, agentRequestMessage, sha256Hex, type BountyDetail, type Submission } from "@dito/model";
import { baselineHookSource, encodeBase64, optimizedHookSource, textToBytes } from "@dito/verifier";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { gzipSync } from "node:zlib";
import { privateKeyToAccount } from "viem/accounts";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/worker/app";
import { confirmPayout } from "../src/worker/settlement";

const testEnv = env as typeof env & { DB: D1Database; TEST_MIGRATIONS: D1Migration[] };
const solverKey = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as const;
const rivalKey = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6" as const;
const solver = privateKeyToAccount(solverKey);
const rival = privateKeyToAccount(rivalKey);
const text = "Dito ".repeat(80);

function draft(overrides: Record<string, unknown> = {}) {
  return {
    title: "Compress the sample",
    rewardAmount: "0.02",
    rewardNetwork: "sepolia",
    verifier: "compression",
    fileName: "sample.txt",
    fileBase64: encodeBase64(textToBytes(text)),
    targetBytes: 1000,
    deadline: new Date(Date.now() + 86_400_000).toISOString(),
    ...overrides,
  };
}

beforeEach(async () => {
  for (const table of ["events", "submissions", "attempts", "hosted_agents", "agents", "chain_receipts", "memory_escrow", "bounties", "d1_migrations"]) {
    await testEnv.DB.exec(`DROP TABLE IF EXISTS ${table}`);
  }
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});

describe("paid compression bounty", () => {
  it("publishes, funds, rejects a bad file, pays one solver, and ignores a replay", async () => {
    const created = await postDraft();
    const { bounty, editToken } = await created.json<{ bounty: { id: string }; editToken: string }>();

    const hedera = await postDraft({ rewardNetwork: "hedera-testnet" });
    const hederaBody = await hedera.json<{ bounty: { id: string }; editToken: string }>();
    const blocked = await publish(hederaBody.bounty.id, hederaBody.editToken);
    if (blocked.status === 503) {
      const blockedBody = await blocked.json<{ error: string }>();
      expect(blockedBody.error).toMatch(/Hedera/);
    } else {
      expect(blocked.status).toBe(200);
    }

    const published = await publish(bounty.id, editToken);
    expect(published.status).toBe(200);
    const locked = await patchDraft(bounty.id, { title: "Changed" }, editToken);
    expect(locked.status).toBe(409);

    const unauthenticated = await app.request(`https://dito.test/api/bounties/${bounty.id}/attempts`, { method: "POST", body: "{}" }, testEnv);
    expect(unauthenticated.status).toBe(401);

    const funded = await fund(bounty.id, editToken);
    expect(funded.status).toBe(200);

    await register(solver, "Reference solver");
    await register(rival, "Rival solver");
    const attempt = await startAttempt(bounty.id, solver);
    const rivalAttempt = await startAttempt(bounty.id, rival);

    const rejected = await submit(bounty.id, attempt, solver, encodeBase64(textToBytes(text)));
    expect(rejected.verdict).toBe("rejected");
    expect(rejected.reason).toContain("not gzip");

    const copied = await submit(bounty.id, rivalAttempt, rival, encodeBase64(textToBytes(text)));
    expect(copied.verdict).toBe("rejected");
    expect(copied.reason).toContain("copy");

    const { compressGzip } = await import("@dito/verifier");
    const gzip = encodeBase64(await compressGzip(textToBytes(text)));
    const accepted = await submit(bounty.id, attempt, solver, gzip);
    expect(accepted.verdict).toBe("accepted");

    const replay = await submit(bounty.id, attempt, solver, gzip);
    expect(replay.id).toBe(accepted.id);

    const otherGzip = gzipSync(textToBytes(text), { level: 1 });
    const late = await submit(bounty.id, rivalAttempt, rival, encodeBase64(otherGzip));
    expect(late.verdict).toBe("rejected");
    expect(late.reason).toContain("already accepted");

    const detail = await readBounty(bounty.id);
    expect(detail.status).toBe("paid");
    expect(detail.events.filter((event) => event.kind === "paid")).toHaveLength(1);
    expect(detail.attempts).toHaveLength(2);
    const roster = await app.request("https://dito.test/api/agents", {}, testEnv);
    const agents = await roster.json<{ agents: Array<{ address: string; presence: string; results: { accepted: number; rejected: number }; earnings: Array<{ amount: string }> }> }>();
    const winner = agents.agents.find((agent) => agent.address === solver.address);
    expect(winner?.presence).toBe("available");
    expect(winner?.results.accepted).toBe(1);
    expect(winner?.earnings[0]?.amount).toBe("0.02");
    const checks = await app.request("https://dito.test/api/verifier", {}, testEnv);
    const verifier = await checks.json<{
      verifier: { activity: Array<{ verdict: string }>; stats: { checks: number; accepted: number; rejected: number; paid: number } };
    }>();
    expect(verifier.verifier.activity.some((item) => item.verdict === "accepted")).toBe(true);
    expect(verifier.verifier.stats.accepted).toBe(1);
    expect(verifier.verifier.stats.checks).toBe(verifier.verifier.stats.accepted + verifier.verifier.stats.rejected);
    expect(verifier.verifier.stats.paid).toBe(1);

    await confirmPayout(testEnv, bounty.id);
    const again = await readBounty(bounty.id);
    expect(again.events.filter((event) => event.kind === "paid")).toHaveLength(1);
    const receipts = await testEnv.DB.prepare("SELECT COUNT(*) AS count FROM chain_receipts WHERE bounty_id = ? AND kind = 'paid'")
      .bind(bounty.id)
      .first<{ count: number }>();
    expect(receipts?.count).toBe(1);
  });

  it("pays a hook that stays under the storage-read target and rejects the baseline", async () => {
    const created = await postDraft({
      title: "Tighten the fee hook",
      verifier: "hook",
      fileName: "",
      fileBase64: "",
      targetBytes: 1,
    });
    expect(created.status).toBe(201);
    const { bounty, editToken } = await created.json<{ bounty: { id: string; verifier: string }; editToken: string }>();
    expect(bounty.verifier).toBe("hook");
    const published = await publish(bounty.id, editToken);
    expect(published.status).toBe(200);
    const funded = await fund(bounty.id, editToken);
    expect(funded.status).toBe(200);

    await register(solver, "Reference solver");
    const attempt = await startAttempt(bounty.id, solver);
    const rejected = await submit(bounty.id, attempt, solver, encodeBase64(textToBytes(baselineHookSource)));
    expect(rejected.verdict).toBe("rejected");
    expect(rejected.reason).toMatch(/storage reads/);
    const accepted = await submit(bounty.id, attempt, solver, encodeBase64(textToBytes(optimizedHookSource)));
    expect(accepted.verdict).toBe("accepted");
    const detail = await readBounty(bounty.id);
    expect(detail.status).toBe("paid");
  });

  it("refunds after the deadline and then refuses another payout", async () => {
    const created = await postDraft();
    const { bounty, editToken } = await created.json<{ bounty: { id: string }; editToken: string }>();
    expect((await publish(bounty.id, editToken)).status).toBe(200);
    expect((await fund(bounty.id, editToken)).status).toBe(200);

    const tooEarly = await app.request(
      `https://dito.test/api/bounties/${bounty.id}/refund`,
      { method: "POST", body: "{}", headers: { authorization: `Bearer ${editToken}`, "content-type": "application/json" } },
      testEnv,
    );
    expect(tooEarly.status).toBe(409);

    const past = new Date(Date.now() - 60_000).toISOString();
    await testEnv.DB.prepare("UPDATE bounties SET deadline = ? WHERE id = ?").bind(past, bounty.id).run();
    await testEnv.DB.prepare("UPDATE memory_escrow SET deadline = ? WHERE bounty_key = ?")
      .bind(Math.floor(Date.now() / 1000) - 60, bountyKey(bounty.id))
      .run();

    const refunded = await app.request(
      `https://dito.test/api/bounties/${bounty.id}/refund`,
      { method: "POST", body: "{}", headers: { authorization: `Bearer ${editToken}`, "content-type": "application/json" } },
      testEnv,
    );
    expect(refunded.status).toBe(200);
    const detail = await readBounty(bounty.id);
    expect(detail.status).toBe("refunded");

    const second = await app.request(
      `https://dito.test/api/bounties/${bounty.id}/refund`,
      { method: "POST", body: "{}", headers: { authorization: `Bearer ${editToken}`, "content-type": "application/json" } },
      testEnv,
    );
    expect(second.status).toBe(409);

    await register(solver, "Reference solver");
    const attempt = await app.request(
      `https://dito.test/api/bounties/${bounty.id}/attempts`,
      { method: "POST", body: "{}", headers: await agentHeaders(solver, "POST", `/api/bounties/${bounty.id}/attempts`, "{}") },
      testEnv,
    );
    expect(attempt.status).toBe(409);
    expect(detail.events.filter((event) => event.kind === "refunded")).toHaveLength(1);
  });
});

async function postDraft(overrides?: Record<string, unknown>): Promise<Response> {
  return app.request(
    "https://dito.test/api/bounties",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(draft(overrides)) },
    testEnv,
  );
}

function publish(id: string, token: string): Promise<Response> {
  return app.request(
    `https://dito.test/api/bounties/${id}/publish`,
    {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: "{}",
    },
    testEnv,
  );
}

function fund(id: string, token: string): Promise<Response> {
  return app.request(
    `https://dito.test/api/bounties/${id}/funding`,
    { method: "POST", headers: { authorization: `Bearer ${token}` } },
    testEnv,
  );
}

function patchDraft(id: string, overrides: Record<string, unknown>, token: string): Promise<Response> {
  return app.request(
    `https://dito.test/api/bounties/${id}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(draft(overrides)),
    },
    testEnv,
  );
}

async function register(account: ReturnType<typeof privateKeyToAccount>, name: string): Promise<void> {
  const specialty = "Compression";
  const message = agentRegisterMessage(account.address, name, specialty);
  const signature = await account.signMessage({ message });
  const response = await app.request(
    "https://dito.test/api/agents",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, specialty, address: account.address, signature }),
    },
    testEnv,
  );
  expect(response.status).toBe(200);
}

async function startAttempt(id: string, account: ReturnType<typeof privateKeyToAccount>): Promise<string> {
  const path = `/api/bounties/${id}/attempts`;
  const response = await app.request(
    `https://dito.test${path}`,
    { method: "POST", body: "{}", headers: await agentHeaders(account, "POST", path, "{}") },
    testEnv,
  );
  expect(response.status).toBe(201);
  const body = await response.json<{ attempt: { id: string } }>();
  return body.attempt.id;
}

async function submit(id: string, attemptId: string, account: ReturnType<typeof privateKeyToAccount>, artifactBase64: string): Promise<Submission> {
  const path = `/api/bounties/${id}/attempts/${attemptId}/submissions`;
  const body = JSON.stringify({ artifactBase64 });
  const response = await app.request(
    `https://dito.test${path}`,
    { method: "POST", body, headers: await agentHeaders(account, "POST", path, body) },
    testEnv,
  );
  const payloadText = await response.text();
  expect(payloadText, `status ${response.status}`).toContain("submission");
  const payload = JSON.parse(payloadText) as { submission: Submission };
  return payload.submission;
}

async function readBounty(id: string): Promise<BountyDetail> {
  const response = await app.request(`https://dito.test/api/bounties/${id}`, {}, testEnv);
  expect(response.status).toBe(200);
  const body = await response.json<{ bounty: BountyDetail }>();
  return body.bounty;
}

async function agentHeaders(account: ReturnType<typeof privateKeyToAccount>, method: string, path: string, body: string): Promise<Headers> {
  const timestamp = String(Date.now());
  const bodyHash = await sha256Hex(new TextEncoder().encode(body));
  const message = agentRequestMessage({ address: account.address, timestamp, method, path, bodyHash });
  const signature = await account.signMessage({ message });
  const headers = new Headers({ "content-type": "application/json" });
  headers.set("dito-address", account.address);
  headers.set("dito-timestamp", timestamp);
  headers.set("dito-signature", signature);
  return headers;
}
