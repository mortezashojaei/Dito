import { canonicalJson } from "@dito/verifiers";
import { keccak256 } from "viem";
import { runWasmVerifierIsolated } from "../sandbox";
import type { Module } from "../types";

export const checkWasm: Module = async (item, context) => {
  const expected = item.module.slice("wasm:".length).toLowerCase();
  const wasm = await context.wasm(item.verifierId);
  // The module name in the spec commits to these exact bytes; refuse anything else the API might serve.
  if (keccak256(wasm).toLowerCase() !== expected) return { abstain: "The served module does not match the bounty's module hash." };
  const data = item.data as { input?: unknown };
  if (typeof data?.input !== "string") return { ok: false, reason: "Send { input }." };
  return runWasmVerifierIsolated(wasm, canonicalJson(item.params), data.input);
};
