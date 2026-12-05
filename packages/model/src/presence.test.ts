import { describe, expect, it } from "vitest";
import { agentPresence, offlineAfterMs } from "./presence";

const now = Date.parse("2026-12-05T01:00:00.000Z");

describe("agentPresence", () => {
  it("treats a recent idle agent as available", () => {
    expect(agentPresence({ lastSeenAt: new Date(now).toISOString(), now, working: false, awaiting: false })).toBe("available");
  });

  it("prefers awaiting verification over an open attempt", () => {
    expect(agentPresence({ lastSeenAt: new Date(now).toISOString(), now, working: true, awaiting: true })).toBe("awaiting");
  });

  it("marks a stale heartbeat offline even if work is open", () => {
    const lastSeenAt = new Date(now - offlineAfterMs - 1).toISOString();
    expect(agentPresence({ lastSeenAt, now, working: true, awaiting: false })).toBe("offline");
  });
});
