import { z } from "zod";
import type { AttestedVerifier, FileRef } from "../types";
import { fail, fromZod } from "../util";

export const compressionFormats = ["gzip", "deflate", "brotli", "wasm"] as const;
export type CompressionFormat = (typeof compressionFormats)[number];

type Params = { files: FileRef[]; formats: CompressionFormat[]; maxBytes: number | null };
type Submission = { format: CompressionFormat; parts: string[]; decoder?: string };

const fileRef = z.object({
  name: z.string().trim().min(1).max(180),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().min(1).max(262_144),
});

export const compression: AttestedVerifier<Params, Submission> = {
  id: "compression",
  runtime: "attested",
  module: "dito:compression@1",
  family: "reproduce",
  title: "Compress a corpus",
  tagline: "Same bytes back, fewer bytes sent",
  description:
    "Upload up to four files and choose the formats you accept. The verification machine decompresses every part and compares it byte for byte. Allow \"bring your own decompressor\" and the WASM decoder counts toward the size, as in the Hutter Prize.",
  modes: ["best", "first"],
  scoreLabel: "total bytes",
  fields: [
    { key: "files", label: "Files", kind: "files", help: "Up to 4 files, 256 KB each." },
    {
      key: "formats",
      label: "Accepted formats",
      kind: "multiselect",
      options: [
        { value: "gzip", label: "gzip" },
        { value: "deflate", label: "raw deflate" },
        { value: "brotli", label: "brotli" },
        { value: "wasm", label: "Own decoder (WASM, counted in size)" },
      ],
    },
    { key: "maxBytes", label: "Largest total size you will pay for", kind: "integer", optional: true, min: 1, help: "Leave empty to pay the smallest by the deadline." },
  ],
  submission: {
    format: '{ "format": "gzip" | "deflate" | "brotli" | "wasm", "parts": [base64 per file], "decoder"?: base64 wasm }',
    example: '{ "format": "brotli", "parts": ["G0gAAI…"] }',
  },
  parseParams(raw) {
    const parsed = fromZod(
      z
        .object({
          files: z.array(fileRef).min(1, "Add a file").max(4, "Up to 4 files"),
          formats: z.array(z.enum(compressionFormats)).min(1, "Accept at least one format"),
          maxBytes: z.union([z.coerce.number().int().min(1), z.literal(""), z.null()]).optional(),
        })
        .safeParse(raw),
    );
    if (!parsed.ok) return parsed;
    const maxBytes = typeof parsed.value.maxBytes === "number" ? parsed.value.maxBytes : null;
    return { ok: true, value: { files: parsed.value.files, formats: [...new Set(parsed.value.formats)].sort() as CompressionFormat[], maxBytes } };
  },
  summarize: (params) => [
    `${params.files.length} file${params.files.length === 1 ? "" : "s"}, ${params.files.reduce((sum, file) => sum + file.size, 0)} bytes`,
    `Formats: ${params.formats.join(", ")}`,
    params.maxBytes ? `Pay at ${params.maxBytes} bytes or fewer.` : "Pay the smallest total.",
  ],
  files: (params) => params.files,
  parseSubmission(raw) {
    const parsed = fromZod(
      z
        .object({
          format: z.enum(compressionFormats),
          parts: z.array(z.string().max(400_000)).min(1).max(4),
          decoder: z.string().max(700_000).optional(),
        })
        .safeParse(raw),
    );
    if (!parsed.ok) return parsed;
    if (parsed.value.format === "wasm" && !parsed.value.decoder) return fail("decoder", "Include the WASM decoder");
    return parsed;
  },
};
