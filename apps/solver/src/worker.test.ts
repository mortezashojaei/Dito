import { beforeEach, describe, expect, it, vi } from "vitest";
import { verifyHook } from "@dito/verifier";
import { runConfiguredSolvers } from "./run";
import worker from "./worker";

vi.mock("./run", () => ({ runConfiguredSolvers: vi.fn(async () => []) }));

const env = { API_URL: "https://example.test" };

function expectHookEnabled() {
  const actions = vi.mocked(runConfiguredSolvers).mock.calls[0]?.[1];
  expect(actions?.hookSource).toBeTruthy();
  expect(verifyHook(actions!.hookSource!, 1)).toEqual({ ok: true, reads: 1 });
}

describe("deployed Hook support", () => {
  beforeEach(() => vi.clearAllMocks());

  it("supplies the optimized Hook when invoked manually", async () => {
    await worker.fetch(new Request(env.API_URL), env);
    expectHookEnabled();
  });

  it("supplies the optimized Hook on scheduled runs", async () => {
    let pending: Promise<unknown> | undefined;
    worker.scheduled({ scheduledTime: Date.now(), cron: "* * * * *" }, env, {
      waitUntil(promise) { pending = promise; },
    });
    await pending;
    expectHookEnabled();
  });
});
