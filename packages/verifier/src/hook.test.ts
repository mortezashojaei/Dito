import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { baselineHookSource, optimizedHookSource, packedHookSource, storageReads, verifyHook } from "./hook";

describe("verifyHook", () => {
  it("matches the Foundry sources", () => {
    const root = new URL("../../../packages/hook/src/", import.meta.url);
    expect(readFileSync(new URL("BaselineHook.sol", root), "utf8")).toBe(baselineHookSource);
    expect(readFileSync(new URL("OptimizedHook.sol", root), "utf8")).toBe(optimizedHookSource);
    expect(readFileSync(new URL("PackedHook.sol", root), "utf8")).toBe(packedHookSource);
  });

  it("rejects the two-read hook and accepts the packed hook", () => {
    expect(storageReads(baselineHookSource)).toBe(2);
    expect(verifyHook(baselineHookSource, 1).ok).toBe(false);
    expect(verifyHook(optimizedHookSource, 1)).toEqual({ ok: true, reads: 1 });
    expect(verifyHook(packedHookSource, 1)).toEqual({ ok: true, reads: 1 });
  });

  it("rejects a hook that drops the fee cap", () => {
    const stripped = optimizedHookSource.replace("if (fee > cap) fee = cap;", "fee = fee;");
    const verdict = verifyHook(stripped, 1);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toMatch(/cap/);
  });
});
