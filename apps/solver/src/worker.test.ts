import { beforeEach, describe, expect, it, vi } from "vitest";
import { runConfiguredSolvers } from "./run";
import worker from "./worker";

vi.mock("./run", () => ({ runConfiguredSolvers: vi.fn(async () => []) }));

const env = { API_URL: "https://example.test" };

function expectHookEnabled() {
  expect(runConfiguredSolvers).toHaveBeenCalledWith(env);
}

describe("deployed specialist runner", () => {
  beforeEach(() => vi.clearAllMocks());

  it("runs configured specialists when invoked manually", async () => {
    await worker.fetch(new Request(env.API_URL), env);
    expectHookEnabled();
  });

  it("runs configured specialists on scheduled runs", async () => {
    let pending: Promise<unknown> | undefined;
    worker.scheduled({ scheduledTime: Date.now(), cron: "* * * * *" }, env, {
      waitUntil(promise) { pending = promise; },
    });
    await pending;
    expectHookEnabled();
  });
});
