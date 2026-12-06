import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runWasmVerifier } from "./wasm";

const nqueens = new Uint8Array(readFileSync(new URL("../../../examples/nqueens/build/nqueens.wasm", import.meta.url)));

describe("community WASM verifier", () => {
  it("accepts a valid board", async () => {
    expect(await runWasmVerifier(nqueens, '{"n":"8"}', "0 4 7 5 2 6 1 3")).toEqual({ ok: true, score: 0n });
  });

  it("rejects attacking queens", async () => {
    const result = await runWasmVerifier(nqueens, '{"n":"4"}', "0 1 2 3");
    expect(result.ok).toBe(false);
  });

  it("refuses modules with imports", async () => {
    // (module (import "env" "f" (func)))
    const withImport = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 2, 9, 1, 3, 101, 110, 118, 1, 102, 0, 0]);
    const result = await runWasmVerifier(withImport, "{}", "");
    expect(result).toEqual({ ok: false, reason: "The module must not import anything." });
  });
});

describe("inspectWasm", () => {
  it("lists exports and imports without compiling", async () => {
    const { inspectWasm } = await import("./wasm");
    expect(inspectWasm(nqueens)).toEqual({ imports: 0, exports: ["alloc", "verify", "memory"] });
    expect(inspectWasm(new Uint8Array([1, 2, 3]))).toBe("The module is not valid WebAssembly.");
  });
});
