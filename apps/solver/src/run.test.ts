import type { BountyDetail } from "@dito/model";
import { describe, expect, it } from "vitest";
import { waitForRival, worthSending } from "./run";
import { specialists } from "./specialists";

const bounty = (overrides: Partial<BountyDetail>): BountyDetail =>
  ({ status: "open", deadline: new Date(Date.now() + 3600_000).toISOString(), mode: "best", bestScore: null, submissions: [], ...overrides }) as BountyDetail;

describe("worthSending", () => {
  it("only sends an improvement in best-score mode", () => {
    expect(worthSending(bounty({ bestScore: "40" }), [], 40n)).toBe(false);
    expect(worthSending(bounty({ bestScore: "40" }), [], 39n)).toBe(true);
  });

  it("waits while its own work is being checked", () => {
    expect(worthSending(bounty({ mode: "first" }), [{ status: "pending" } as never], undefined)).toBe(false);
  });

  it("stops after a closed bounty", () => {
    expect(worthSending(bounty({ status: "paid" }), [], 1n)).toBe(false);
  });
});

describe("specialists", () => {
  it("each has its own key", () => {
    expect(new Set(specialists.map((item) => item.key)).size).toBe(specialists.length);
  });

  it("fits the API's 80-character limits", () => {
    for (const item of specialists) {
      expect(item.specialty.length, item.id).toBeLessThanOrEqual(80);
      expect(item.name.length, item.id).toBeLessThanOrEqual(80);
    }
  });
});

describe("payment preference", () => {
  it("only takes live bounties on chains the agent's ENS name prefers", async () => {
    const { paysWhereIWant } = await import("./run");
    const hedera = [{ network: "hedera-testnet" }];
    expect(paysWhereIWant({ network: "sepolia", chainMode: "live" }, hedera)).toBe(false);
    expect(paysWhereIWant({ network: "hedera-testnet", chainMode: "live" }, hedera)).toBe(true);
    expect(paysWhereIWant({ network: "sepolia", chainMode: "memory" }, hedera)).toBe(true);
    expect(paysWhereIWant({ network: "sepolia", chainMode: "live" }, [])).toBe(true);
  });
});

describe("racing the rival", () => {
  const lean = (submissions: Array<{ agentName: string }>, age: number) =>
    bounty({ verifierId: "lean", createdAt: new Date(Date.now() - age).toISOString(), submissions: submissions as never });

  it("lets the rival answer first, then stops waiting once it has", () => {
    expect(waitForRival(lean([], 10_000), "prover")).toBe(true);
    expect(waitForRival(lean([{ agentName: "rival.dito.eth" }], 10_000), "prover")).toBe(false);
    expect(waitForRival(lean([], 10_000), "rival")).toBe(false);
  });

  it("stops waiting after 100 seconds", () => {
    expect(waitForRival(lean([], 120_000), "ai-prover")).toBe(false);
  });
});
