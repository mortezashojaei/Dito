import { bountyKey, contracts, encodeAttestorSpec } from "@dito/chain";
import { encodeBase64, evmChallenge, hookChallenge, moduleHash, paramsHash, sha256Hex, submissionHashOf } from "@dito/verifiers";
import { readFileSync } from "node:fs";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { judge } from "./attest";
import { axiomsUsed } from "./modules/lean";
import type { ModuleContext, WorkItem } from "./types";

const me = privateKeyToAccount("0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a").address;
const payee = "0x0000000000000000000000000000000000000B0B" as Hex;
const corpus = new TextEncoder().encode("the quick brown fox jumps over the lazy dog ".repeat(40));
const nqueens = new Uint8Array(readFileSync(new URL("../../../examples/nqueens/build/nqueens.wasm", import.meta.url)));

const context: ModuleContext = {
  blob: async () => corpus,
  wasm: async () => nqueens,
  rpcUrl: () => "http://127.0.0.1:1",
  leanBin: "/nonexistent/lean",
};

function item(module: string, params: unknown, data: unknown, overrides: Partial<WorkItem> = {}): WorkItem {
  const key = bountyKey("bounty");
  return {
    submissionId: "s",
    bountyId: "b",
    bountyKey: key,
    spec: encodeAttestorSpec({ attestors: [me], threshold: 1, moduleHash: moduleHash(module), paramsHash: paramsHash(params) }),
    escrow: null,
    chainMode: "memory",
    verifierId: module.startsWith("wasm:") ? "wasm-demo" : module,
    module,
    moduleHash: moduleHash(module),
    paramsHash: paramsHash(params),
    params,
    data,
    agentAddress: payee,
    payee,
    submissionHash: submissionHashOf(key, payee, data),
    submittedAt: new Date().toISOString(),
    bountyCreatedAt: new Date().toISOString(),
    deadline: new Date(Date.now() + 3600_000).toISOString(),
    network: "sepolia",
    chainId: 31337,
    attestorSet: "0x00000000000000000000000000000000000A7735",
    ...overrides,
  };
}

describe("compression", async () => {
  const file = { name: "fox.txt", sha256: await sha256Hex(corpus), size: corpus.byteLength };
  const params = { files: [file], formats: ["brotli", "gzip"], maxBytes: null };

  it("scores a brotli part by its size", async () => {
    const part = brotliCompressSync(corpus);
    const result = await judge(item("dito:compression@1", params, { format: "brotli", parts: [encodeBase64(part)] }), context, me);
    expect(result).toMatchObject({ ok: true, score: BigInt(part.byteLength) });
  });

  it("rejects bytes that decompress to something else", async () => {
    const part = gzipSync(new TextEncoder().encode("not the corpus"));
    const result = await judge(item("dito:compression@1", params, { format: "gzip", parts: [encodeBase64(part)] }), context, me);
    expect(result).toMatchObject({ ok: false });
  });

  it("rejects a format the requester did not accept", async () => {
    const result = await judge(item("dito:compression@1", params, { format: "deflate", parts: ["AA=="] }), context, me);
    expect(result).toMatchObject({ ok: false, reason: "deflate is not an accepted format." });
  });
});

describe("independent checks", () => {
  it("abstains when the API's params do not match the spec", async () => {
    const work = item("dito:evm@1", { a: 1 }, {});
    const result = await judge({ ...work, params: { a: 2 } }, context, me);
    expect(result).toEqual({ abstain: "The settings do not match the bounty's spec." });
  });

  it("abstains when the submission hash does not match the data", async () => {
    const work = item("dito:evm@1", { a: 1 }, { initcode: "0x00" });
    const result = await judge({ ...work, data: { initcode: "0x01" } }, context, me);
    expect(result).toEqual({ abstain: "The submission hash does not match its data." });
  });

  it("fails late work", async () => {
    const result = await judge(item("dito:evm@1", {}, {}, { submittedAt: new Date(Date.now() + 7200_000).toISOString() }), context, me);
    expect(result).toEqual({ ok: false, reason: "Submitted after the deadline." });
  });
});

describe("EVM challenge", () => {
  it("passes the packed hook and reports its gas", async () => {
    const parsed = evmChallenge.parseParams(hookChallenge("31457"));
    if (!parsed.ok) throw new Error("parse");
    const result = await judge(item("dito:evm@1", parsed.value, { initcode: contracts.PackedFeeHook.bytecode }), context, me);
    expect(result).toMatchObject({ ok: true });
  });

  it("fails the reference hook against a target below it", async () => {
    const parsed = evmChallenge.parseParams(hookChallenge("31457"));
    if (!parsed.ok) throw new Error("parse");
    const result = await judge(item("dito:evm@1", parsed.value, { initcode: contracts.BaselineFeeHook.bytecode }), context, me);
    expect(result).toMatchObject({ ok: false });
  });
});

describe("community WASM", () => {
  const module = `wasm:${keccak256(nqueens)}`;

  it("runs the published module in a sandbox", async () => {
    expect(await judge(item(module, { n: "6" }, { input: "1 3 5 0 2 4" }), context, me)).toEqual({ ok: true, score: 0n });
    expect(await judge(item(module, { n: "4" }, { input: "0 1 2 3" }), context, me)).toMatchObject({ ok: false });
  });

  it("abstains if the server hands out different bytes", async () => {
    const other = `wasm:${keccak256(new Uint8Array([1]))}`;
    expect(await judge(item(other, { n: "4" }, { input: "1 3 0 2" }), context, me)).toEqual({ abstain: "The served module does not match the bounty's module hash." });
  });
});

describe("lean", () => {
  it("abstains without a Lean install", async () => {
    const result = await judge(item("dito:lean4-core@1", { statement: "1 + 1 = 2" }, { proof: "rfl" }), context, me);
    expect(result).toEqual({ abstain: "Lean is not installed on this attestor." });
  });

  it("reads the axioms Lean reports", () => {
    expect(axiomsUsed("'dito_target' does not depend on any axioms")).toEqual([]);
    expect(axiomsUsed("'dito_target' depends on axioms: [propext, Quot.sound]")).toEqual(["propext", "Quot.sound"]);
    expect(axiomsUsed("error")).toBeNull();
  });
});
