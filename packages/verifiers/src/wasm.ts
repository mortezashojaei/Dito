import type { CheckResult } from "./types";

type Exports = {
  memory: WebAssembly.Memory;
  alloc: (len: number) => number;
  verify?: (paramsPtr: number, paramsLen: number, inputPtr: number, inputLen: number) => bigint;
  decompress?: (ptr: number, len: number) => bigint;
};

/** Compiles a module and refuses any that imports something: without imports it cannot read clocks, randomness or the network. */
export async function loadPureModule(wasm: Uint8Array): Promise<Exports | string> {
  let module: WebAssembly.Module;
  try {
    module = await WebAssembly.compile(wasm.slice().buffer as ArrayBuffer);
  } catch {
    return "The module is not valid WebAssembly.";
  }
  if (WebAssembly.Module.imports(module).length > 0) return "The module must not import anything.";
  const instance = await WebAssembly.instantiate(module, {});
  const exports = instance.exports as unknown as Exports;
  if (!(exports.memory instanceof WebAssembly.Memory) || typeof exports.alloc !== "function") return "The module must export memory and alloc.";
  return exports;
}

function write(exports: Exports, bytes: Uint8Array): number {
  const pointer = exports.alloc(bytes.byteLength);
  new Uint8Array(exports.memory.buffer, pointer, bytes.byteLength).set(bytes);
  return pointer;
}

/** Runs a published verifier: verify(params, input) >= 0 accepts with that score. */
export async function runWasmVerifier(wasm: Uint8Array, paramsJson: string, input: string): Promise<CheckResult> {
  const exports = await loadPureModule(wasm);
  if (typeof exports === "string") return { ok: false, reason: exports };
  if (typeof exports.verify !== "function") return { ok: false, reason: "The module must export verify." };
  const params = new TextEncoder().encode(paramsJson);
  const data = new TextEncoder().encode(input);
  try {
    const paramsPtr = write(exports, params);
    const inputPtr = write(exports, data);
    const result = BigInt(exports.verify(paramsPtr, params.byteLength, inputPtr, data.byteLength));
    if (result < 0n) return { ok: false, reason: `The verifier rejected the submission (code ${result}).` };
    return { ok: true, score: result };
  } catch {
    return { ok: false, reason: "The verifier trapped." };
  }
}

/** Runs a solver's own decoder: decompress(ptr, len) returns (outPtr << 32) | outLen. */
export async function runWasmDecoder(wasm: Uint8Array, data: Uint8Array, maxOutput: number): Promise<Uint8Array | string> {
  const exports = await loadPureModule(wasm);
  if (typeof exports === "string") return exports;
  if (typeof exports.decompress !== "function") return "The decoder must export decompress.";
  try {
    const pointer = write(exports, data);
    const packed = BigInt.asUintN(64, BigInt(exports.decompress(pointer, data.byteLength)));
    const outPointer = Number(packed >> 32n);
    const outLength = Number(packed & 0xffffffffn);
    if (outLength > maxOutput) return "The decoder produced too much output.";
    if (outPointer + outLength > exports.memory.buffer.byteLength) return "The decoder returned an invalid range.";
    return new Uint8Array(exports.memory.buffer, outPointer, outLength).slice();
  } catch {
    return "The decoder trapped.";
  }
}


export { inspectWasm } from "./wasm-inspect";
