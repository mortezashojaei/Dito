import { describe, expect, it } from "vitest";
import { compression, customVerifier, lean, leanViolation, outcome, paramsHash } from "./index";

describe("lean guard", () => {
  it("accepts ordinary tactic proofs", () => {
    expect(leanViolation("by intro a b; exact Nat.add_comm a b")).toBeNull();
    expect(leanViolation("by\n  intro n\n  induction n with\n  | zero => rfl\n  | succ k ih => simp_all")).toBeNull();
  });

  it("refuses escapes", () => {
    for (const proof of ["sorry", "by exact sorry", "by native_decide", "rfl\n#exit", "by simp -- hi", "rfl\ntheorem x : False := sorry", "by exact (axiom)"]) {
      expect(leanViolation(proof), proof).not.toBeNull();
    }
    expect(lean.parseSubmission({ proof: "by admit" }).ok).toBe(false);
  });
});

describe("attested params", () => {
  it("hashes params independent of key order", () => {
    expect(paramsHash({ a: 1, b: [2, { d: 1, c: 2 }] })).toBe(paramsHash({ b: [2, { c: 2, d: 1 }], a: 1 }));
  });

  it("validates a compression corpus", () => {
    const file = { name: "a.txt", sha256: "a".repeat(64), size: 10 };
    expect(compression.parseParams({ files: [file], formats: ["gzip", "brotli"], maxBytes: "" }).ok).toBe(true);
    expect(compression.parseParams({ files: [], formats: ["gzip"] }).ok).toBe(false);
    expect(compression.parseSubmission({ format: "wasm", parts: ["AA=="] }).ok).toBe(false);
  });

  it("normalizes outcome addresses", () => {
    const parsed = outcome.parseParams({ chain: "hedera-testnet", token: "native", recipient: "0x00000000000000000000000000000000000000aa", minAmount: "5" });
    expect(parsed.ok && parsed.value.recipient).toBe("0x00000000000000000000000000000000000000AA");
  });

  it("builds a form-validated verifier from a manifest", () => {
    const verifier = customVerifier({
      id: "wasm:demo",
      wasmKeccak: "0x01",
      author: "0xabc",
      manifest: {
        name: "N-Queens",
        tagline: "Place n queens",
        description: "",
        modes: ["first"],
        scoreLabel: "none",
        fields: [{ key: "n", label: "Board size", kind: "integer" }],
        submission: { format: "columns", example: "1 3 0 2" },
      },
    });
    expect(verifier.parseParams({ n: "8" })).toEqual({ ok: true, value: { n: "8" } });
    expect(verifier.parseParams({ n: "eight" }).ok).toBe(false);
  });
});
