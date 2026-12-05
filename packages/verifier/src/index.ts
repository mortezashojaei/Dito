import { gzipSync } from "fflate";

export class ExpandedTooFar extends Error {}

export function textToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodeBase64(value: string): Uint8Array | null {
  if (value.length === 0 || value.length > 100_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

export async function compressGzip(payload: Uint8Array): Promise<Uint8Array> {
  // Fixed metadata and the same implementation in browser and worker make
  // previews, submission deduplication, and size targets reproducible.
  let best = gzipSync(payload, { level: 1, mtime: 0 });
  for (const level of [6, 9] as const) {
    const candidate = gzipSync(payload, { level, mtime: 0 });
    if (candidate.byteLength < best.byteLength) best = candidate;
  }
  return best;
}

export async function compressGzipFast(payload: Uint8Array): Promise<Uint8Array> {
  return gzipSync(payload, { level: 1, mem: 4, mtime: 0 });
}

export async function compressGzipSearch(payload: Uint8Array): Promise<Uint8Array> {
  let best = await compressGzip(payload);
  for (const level of [1, 2, 3, 4, 5, 6, 7, 8, 9] as const) {
    for (const mem of [4, 8, 12] as const) {
      const candidate = gzipSync(payload, { level, mem, mtime: 0 });
      if (candidate.byteLength < best.byteLength) best = candidate;
    }
  }
  return best;
}

export async function verifyCompression(
  payload: Uint8Array,
  artifact: Uint8Array,
  targetBytes: number,
): Promise<{ ok: true; size: number } | { ok: false; reason: string }> {
  if (artifact.byteLength === 0) return { ok: false, reason: "The submission is empty." };
  if (artifact.byteLength > targetBytes) {
    return { ok: false, reason: `The file is ${artifact.byteLength} bytes, above the ${targetBytes} byte target.` };
  }

  let decoded: Uint8Array;
  try {
    decoded = await gunzip(artifact, payload.byteLength);
  } catch (error) {
    if (error instanceof ExpandedTooFar) return { ok: false, reason: "Decompressed bytes do not match the original." };
    return { ok: false, reason: "The file is not gzip data Dito can decompress." };
  }

  if (!bytesEqual(decoded, payload)) return { ok: false, reason: "Decompressed bytes do not match the original." };
  return { ok: true, size: artifact.byteLength };
}

async function gunzip(payload: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const stream = new Blob([asBuffer(payload)]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    if (!next.value) continue;
    total += next.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ExpandedTooFar();
    }
    chunks.push(next.value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < left.byteLength; index += 1) difference |= left[index]! ^ right[index]!;
  return difference === 0;
}

function asBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export {
  associateAbi,
  encodeSwapCall,
  hbarValueWei,
  hederaTokenService,
  sauceToken,
  saucerRouter,
  submissionTxHash,
  swapFee,
  swapHbar,
  swapPath,
  swapRouterAbi,
  swapTaskText,
  tinybarsPerHbar,
  verifySwap,
  weiPerTinybar,
  whbarToken,
} from "./swap";
export type { SwapTransaction } from "./swap";
export { baselineHookSource, optimizedHookSource, packedHookSource, storageReads, verifyHook } from "./hook";
