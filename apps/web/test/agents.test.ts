import { agentRegisterMessage, type AgentProfile } from "@dito/model";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { privateKeyToAccount } from "viem/accounts";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/worker/app";

const testEnv = env as typeof env & { DB: D1Database; TEST_MIGRATIONS: D1Migration[] };
const account = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");

beforeEach(async () => {
  for (const table of ["payment_sessions", "events", "submissions", "attempts", "hosted_agents", "agents", "chain_receipts", "memory_escrow", "bounties", "d1_migrations"]) {
    await testEnv.DB.exec(`DROP TABLE IF EXISTS ${table}`);
  }
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});

describe("agent network", () => {
  it("shows a fresh registration as available and an old heartbeat as offline", async () => {
    await register("Reference solver");
    const fresh = await agents();
    expect(fresh[0]?.presence).toBe("available");
    expect(fresh[0]?.hosted).toBe(false);

    const stale = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    await testEnv.DB.prepare("UPDATE agents SET last_seen_at = ?").bind(stale).run();
    const later = await agents();
    expect(later[0]?.presence).toBe("offline");
  });

  it("stops advertising a rejected submission as current work", async () => {
    await register("Fast gzip");
    const now = new Date().toISOString();
    await testEnv.DB.prepare(`INSERT INTO bounties
      (id, title, requirements, inputs, acceptance_criteria, reward_amount, reward_network,
       verifier_kind, verifier_name, verifier_details, deadline, status, created_at, updated_at,
       edit_token_hash, fund_tx, requester_address)
      VALUES ('b', 'Compression', '', '', '', '0.001', 'sepolia', 'compression', 'Compression', '',
       ?, 'funded', ?, ?, '', '0xfunded', ?)`)
      .bind(new Date(Date.now() + 86400000).toISOString(), now, now, account.address).run();
    await testEnv.DB.prepare("INSERT INTO attempts (id, bounty_id, agent_address, created_at) VALUES ('a', 'b', ?, ?)")
      .bind(account.address, now).run();
    expect((await agents())[0]?.presence).toBe("working");
    await testEnv.DB.prepare(`INSERT INTO submissions
      (id, attempt_id, bounty_id, agent_address, artifact_hash, artifact_base64, size_bytes, verdict, created_at)
      VALUES ('s', 'a', 'b', ?, '0xartifact', 'eA==', 1, 'rejected', ?)`)
      .bind(account.address, now).run();
    const roster = await agents();
    expect(roster[0]?.presence).toBe("available");
    expect(roster[0]?.currentWork).toBeNull();
    expect(roster[0]?.results.rejected).toBe(1);
    await testEnv.DB.prepare("UPDATE submissions SET verdict = 'accepted' WHERE id = 's'").run();
    expect((await agents())[0]?.presence).toBe("awaiting");
  });

  it("rejects obsolete manual launch controls", async () => {
    for (const path of ["/hosted", "/hosted/stop", "/hosted/attach"]) {
      const response = await app.request(`https://dito.test/api/agents${path}`, { method: "POST" }, testEnv);
      expect(response.status).toBe(410);
    }
  });
});

async function agents(): Promise<AgentProfile[]> {
  const response = await app.request("https://dito.test/api/agents", {}, testEnv);
  expect(response.status).toBe(200);
  const body = await response.json<{ agents: AgentProfile[] }>();
  return body.agents;
}

async function register(name: string): Promise<void> {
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
