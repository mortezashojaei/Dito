import { agentRegisterMessage } from "@dito/model";
import { privateKeyToAccount } from "viem/accounts";
import { beforeEach, describe, expect, it } from "vitest";
import { postJson, request, resetDatabase, testEnv } from "./helpers";

const agent = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const live = { ...testEnv, CHAIN_MODE: "sepolia", ENS_PARENT: undefined };

describe("agents are ENS names in live mode", () => {
  beforeEach(resetDatabase);

  it("refuses an agent without an ENS name", async () => {
    const signature = await agent.signMessage({ message: agentRegisterMessage(agent.address, "Nameless", "testing") });
    const response = await postJson("/api/agents", { address: agent.address, name: "Nameless", specialty: "testing", signature }, {}, live);
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toMatch(/ENS name/);
  });

  it("lists only named agents", async () => {
    const signature = await agent.signMessage({ message: agentRegisterMessage(agent.address, "Local", "testing") });
    expect((await postJson("/api/agents", { address: agent.address, name: "Local", specialty: "testing", signature })).status).toBe(200);
    const local = (await (await request("/api/agents")).json()) as { agents: unknown[] };
    expect(local.agents).toHaveLength(1);
    const onLive = (await (await request("/api/agents", {}, live)).json()) as { agents: unknown[] };
    expect(onLive.agents).toHaveLength(0);
  });
});
