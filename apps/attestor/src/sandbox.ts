import { Worker } from "node:worker_threads";
import type { CheckResult } from "@dito/verifiers";

const workerSource = `
const { parentPort, workerData } = require("node:worker_threads");
(async () => {
  const { kind, wasm, a, b, max } = workerData;
  try {
    const module = await WebAssembly.compile(wasm);
    if (WebAssembly.Module.imports(module).length > 0) return parentPort.postMessage({ error: "The module must not import anything." });
    const { exports } = await WebAssembly.instantiate(module, {});
    const write = (bytes) => { const ptr = exports.alloc(bytes.length); new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes); return ptr; };
    if (kind === "verify") {
      const pa = write(a); const pb = write(b);
      const result = BigInt(exports.verify(pa, a.length, pb, b.length));
      parentPort.postMessage({ result: result.toString() });
    } else {
      const p = write(a);
      const packed = BigInt.asUintN(64, BigInt(exports.decompress(p, a.length)));
      const ptr = Number(packed >> 32n), len = Number(packed & 0xffffffffn);
      if (len > max) return parentPort.postMessage({ error: "The decoder produced too much output." });
      if (ptr + len > exports.memory.buffer.byteLength) return parentPort.postMessage({ error: "The decoder returned an invalid range." });
      parentPort.postMessage({ output: new Uint8Array(exports.memory.buffer, ptr, len).slice() });
    }
  } catch (error) {
    parentPort.postMessage({ error: "The module trapped or is not valid WebAssembly." });
  }
})();
`;

type Reply = { result?: string; output?: Uint8Array; error?: string };

/** Runs untrusted WASM in a separate thread with a time and memory limit, so a module cannot hang the attestor. */
function isolated(data: { kind: "verify" | "decode"; wasm: Uint8Array; a: Uint8Array; b?: Uint8Array; max?: number }, timeoutMs = 10_000): Promise<Reply> {
  return new Promise((resolve) => {
    const worker = new Worker(workerSource, { eval: true, workerData: data, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    const timer = setTimeout(() => {
      void worker.terminate();
      resolve({ error: "The module ran out of time." });
    }, timeoutMs);
    worker.once("message", (reply: Reply) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(reply);
    });
    worker.once("error", () => {
      clearTimeout(timer);
      resolve({ error: "The module crashed." });
    });
  });
}

export async function runWasmVerifierIsolated(wasm: Uint8Array, paramsJson: string, input: string): Promise<CheckResult> {
  const reply = await isolated({ kind: "verify", wasm, a: new TextEncoder().encode(paramsJson), b: new TextEncoder().encode(input) });
  if (reply.error) return { ok: false, reason: reply.error };
  const result = BigInt(reply.result ?? "-1");
  return result < 0n ? { ok: false, reason: `The verifier rejected the submission (code ${result}).` } : { ok: true, score: result };
}

export async function runWasmDecoderIsolated(wasm: Uint8Array, data: Uint8Array, maxOutput: number): Promise<Uint8Array | string> {
  const reply = await isolated({ kind: "decode", wasm, a: data, max: maxOutput });
  if (reply.error) return reply.error;
  return reply.output ?? "The decoder returned nothing.";
}
