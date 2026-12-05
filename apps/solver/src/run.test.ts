import { beforeEach, describe, expect, it, vi } from "vitest";
import { runSolver } from "./http";
import { runConfiguredSolvers, specialists, type SolverEnv } from "./run";
import { compressGzipFast, compressGzipSearch, verifyCompression, verifyHook } from "@dito/verifier";
import { minimumSwapOutput } from "./swap";

vi.mock("./http", () => ({ runSolver: vi.fn(async () => []) }));
const env: SolverEnv = { API_URL: "https://example.test" };
specialists.forEach((definition, index) => {
  env[definition.key] = `0x${(index + 1).toString(16).padStart(64, "0")}`;
});
beforeEach(() => vi.clearAllMocks());

describe("independent specialists", () => {
  it("runs two distinct identities per category without a manual launch", async () => {
    await runConfiguredSolvers(env);
    const calls = vi.mocked(runSolver).mock.calls;
    expect(calls).toHaveLength(6);
    expect(new Set(calls.map(([account]) => account.address)).size).toBe(6);
    for (const verifier of ["compression", "hook", "swap"]) {
      expect(calls.filter((call) => call[4]?.verifier === verifier)).toHaveLength(2);
    }
    const hooks = calls.filter((call) => call[4]?.verifier === "hook").map((call) => call[4]!.hookSource!);
    expect(hooks[0]).not.toBe(hooks[1]);
    for (const source of hooks) expect(verifyHook(source, 1).ok).toBe(true);
  });

  it("rejects shared identities before registering or executing any agent", async () => {
    await expect(runConfiguredSolvers({ ...env, HOOK_PACKED_KEY: env.HOOK_ASSEMBLY_KEY })).rejects.toThrow("distinct wallet");
    expect(runSolver).not.toHaveBeenCalled();
  });

  it("can run a single specialist independently", async () => {
    await runConfiguredSolvers({ ...env, SOLVER_ONLY: "compression-search" });
    expect(runSolver).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runSolver).mock.calls[0]?.[2].name).toBe("Gzip search");
  });

  it("isolates a failed specialist from the other five", async () => {
    vi.mocked(runSolver).mockRejectedValueOnce(new Error("Temporary failure"));
    const notes = await runConfiguredSolvers(env);
    expect(runSolver).toHaveBeenCalledTimes(6);
    expect(notes).toContain("Fast gzip: Temporary failure");
  });

  it("preserves legacy wallets only for direct swaps and fast compression", async () => {
    await runConfiguredSolvers({ API_URL: env.API_URL, SOLVER_PRIVATE_KEY: env.SWAP_DIRECT_KEY, HOSTED_PRIVATE_KEY: env.COMPRESSION_FAST_KEY });
    expect(vi.mocked(runSolver).mock.calls.map((call) => call[4]?.verifier).sort()).toEqual(["compression", "swap"]);
  });
});

describe("strategy results", () => {
  it("both gzip strategies round-trip arbitrary bytes; search is no larger", async () => {
    const input = Uint8Array.from({ length: 4096 }, (_, i) => (i * i + i % 17) % 256);
    const fast = await compressGzipFast(input);
    const searched = await compressGzipSearch(input);
    expect((await verifyCompression(input, fast, input.length)).ok).toBe(true);
    expect((await verifyCompression(input, searched, input.length)).ok).toBe(true);
    expect(searched.length).toBeLessThanOrEqual(fast.length);
  });

  it("simulated swaps retain nonzero minimum output even for small quotes", () => {
    expect(minimumSwapOutput(1000n)).toBe(990n);
    expect(minimumSwapOutput(1n)).toBe(1n);
    expect(() => minimumSwapOutput(0n)).toThrow("zero output");
  });
});
