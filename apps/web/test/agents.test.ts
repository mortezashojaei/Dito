import { agentRegisterMessage, agentRequestMessage, sha256Hex, type AgentProfile, type HostedLaunch } from "@dito/model";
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

  it("launches one hosted compression agent and lets that agent claim it", async () => {
    const first = await launch("Hosted compressor", 2);
    expect(first.status).toBe(201);
    const created = await first.json<{ hosted: HostedLaunch }>();
    expect(created.hosted.template).toBe("compression");
    expect((await launch("Other", 2)).status).toBe(409);

    await register("Someone else");
    const wrong = await attach(created.hosted.id);
    expect(wrong.status).toBe(409);

    await register("Hosted compressor");
    const claimed = await attach(created.hosted.id);
    expect(claimed.status).toBe(200);
    const roster = await agents();
    expect(roster.find((agent) => agent.name === "Hosted compressor")?.hosted).toBe(true);

    expect((await app.request("https://dito.test/api/agents/hosted/stop", { method: "POST" }, testEnv)).status).toBe(200);
    const idle = await app.request("https://dito.test/api/agents/hosted", {}, testEnv);
    expect(await idle.json<{ hosted: HostedLaunch | null }>()).toEqual({ hosted: null });
  });
});

async function agents(): Promise<AgentProfile[]> {
  const response = await app.request("https://dito.test/api/agents", {}, testEnv);
  expect(response.status).toBe(200);
  const body = await response.json<{ agents: AgentProfile[] }>();
  return body.agents;
}

function launch(name: string, maxSubmissions: number): Promise<Response> {
  return app.request(
    "https://dito.test/api/agents/hosted",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, maxSubmissions }) },
    testEnv,
  );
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

async function attach(launchId: string): Promise<Response> {
  const path = "/api/agents/hosted/attach";
  const body = JSON.stringify({ launchId });
  const timestamp = String(Date.now());
  const bodyHash = await sha256Hex(new TextEncoder().encode(body));
  const message = agentRequestMessage({ address: account.address, timestamp, method: "POST", path, bodyHash });
  const signature = await account.signMessage({ message });
  return app.request(
    `https://dito.test${path}`,
    {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "dito-address": account.address,
        "dito-timestamp": timestamp,
        "dito-signature": signature,
      },
    },
    testEnv,
  );
}
