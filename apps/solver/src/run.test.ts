import type { BountyDetail } from "@dito/model";
import { describe, expect, it } from "vitest";
import { worthSending } from "./run";
import { specialists } from "./specialists";

const bounty = (overrides: Partial<BountyDetail>): BountyDetail =>
  ({ status: "open", deadline: new Date(Date.now() + 3600_000).toISOString(), mode: "best", bestScore: null, submissions: [], ...overrides }) as BountyDetail;

describe("worthSending", () => {
  it("only sends an improvement in best-score mode", () => {
    expect(worthSending(bounty({ bestScore: "40" }), [], 40n)).toBe(false);
    expect(worthSending(bounty({ bestScore: "40" }), [], 39n)).toBe(true);
  });

  it("waits while its own work is with the attestors", () => {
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
});
