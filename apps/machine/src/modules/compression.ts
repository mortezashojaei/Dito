import { compression, decodeBase64, sha256Hex, type CompressionFormat } from "@dito/verifiers";
import { brotliDecompressSync, gunzipSync, inflateRawSync } from "node:zlib";
import { runWasmDecoderIsolated } from "../sandbox";
import type { Module } from "../types";

function builtin(format: Exclude<CompressionFormat, "wasm">, data: Uint8Array, maxOutputLength: number): Uint8Array | null {
  try {
    if (format === "gzip") return gunzipSync(data, { maxOutputLength });
    if (format === "deflate") return inflateRawSync(data, { maxOutputLength });
    return brotliDecompressSync(data, { maxOutputLength });
  } catch {
    return null;
  }
}

export const checkCompression: Module = async (item, context) => {
  const params = compression.parseParams(item.params);
  const submission = compression.parseSubmission(item.data);
  if (!params.ok) return { abstain: "The bounty's settings do not parse." };
  if (!submission.ok) return { ok: false, reason: Object.values(submission.errors)[0] ?? "The submission does not parse." };
  const { files, formats, maxBytes } = params.value;
  const { format, parts, decoder } = submission.value;
  if (!formats.includes(format)) return { ok: false, reason: `${format} is not an accepted format.` };
  if (parts.length !== files.length) return { ok: false, reason: `Send one part per file (${files.length}).` };

  let total = 0n;
  let decoderBytes: Uint8Array | null = null;
  if (format === "wasm") {
    decoderBytes = decodeBase64(decoder ?? "", 600_000);
    if (!decoderBytes) return { ok: false, reason: "The decoder is not base64." };
    total += BigInt(decoderBytes.byteLength);
  }
  for (const [index, file] of files.entries()) {
    const part = decodeBase64(parts[index]!, 300_000);
    if (!part) return { ok: false, reason: `Part ${index + 1} is not base64.` };
    total += BigInt(part.byteLength);
    const original = await context.blob(file.sha256);
    const output = format === "wasm" ? await runWasmDecoderIsolated(decoderBytes!, part, original.byteLength) : builtin(format, part, original.byteLength);
    if (output === null || typeof output === "string") return { ok: false, reason: `Part ${index + 1} does not decompress${typeof output === "string" ? `: ${output}` : "."}` };
    if ((await sha256Hex(output)) !== file.sha256) return { ok: false, reason: `Part ${index + 1} does not reproduce ${file.name}.` };
  }
  if (maxBytes != null && total > BigInt(maxBytes)) return { ok: false, reason: `${total} bytes is above the ${maxBytes} byte target.` };
  return { ok: true, score: total, note: `${total} bytes reproduce all ${files.length} files` };
};
