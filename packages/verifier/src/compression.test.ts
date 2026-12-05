import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { compressGzip, textToBytes, verifyCompression } from "./index";

const payload = textToBytes("Dito ".repeat(400));

describe("verifyCompression", () => {
  it("produces identical gzip bytes across retries with zero timestamp metadata", async () => {
    const first = await compressGzip(payload);
    expect(await compressGzip(payload)).toEqual(first);
    expect(first.slice(4, 8)).toEqual(new Uint8Array(4));
  });
  it("accepts gzip under the target that restores the original bytes", async () => {
    const artifact = await compressGzip(payload);
    expect(artifact.byteLength).toBeLessThan(payload.byteLength);
    const verdict = await verifyCompression(payload, artifact, artifact.byteLength);
    expect(verdict).toEqual({ ok: true, size: artifact.byteLength });
  });

  it("rejects a file over the target, a corrupt file, and bytes that decompress to something else", async () => {
    const artifact = await compressGzip(payload);
    const tooBig = await verifyCompression(payload, artifact, artifact.byteLength - 1);
    expect(tooBig.ok).toBe(false);

    const corrupt = await verifyCompression(payload, textToBytes("not gzip"), 1000);
    expect(corrupt).toEqual({ ok: false, reason: "The file is not gzip data Dito can decompress." });

    const other = await compressGzip(textToBytes("different"));
    const mismatch = await verifyCompression(payload, other, 1000);
    expect(mismatch).toEqual({ ok: false, reason: "Decompressed bytes do not match the original." });
  });

  it("accepts a different gzip encoder of the same bytes", async () => {
    const artifact = gzipSync(payload, { level: 1 });
    const verdict = await verifyCompression(payload, artifact, artifact.byteLength);
    expect(verdict.ok).toBe(true);
  });
});
