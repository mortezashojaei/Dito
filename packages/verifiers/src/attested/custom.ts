import { getAddress, isAddress, isHex } from "viem";
import { z } from "zod";
import type { AttestedVerifier, Field, FieldKind, Parsed } from "../types";
import { fail, fromZod } from "../util";

/** What an author publishes with a WASM verifier. The form is generated from `fields`. */
export type CustomManifest = {
  name: string;
  tagline: string;
  description: string;
  modes: Array<"first" | "best">;
  scoreLabel: string;
  fields: Field[];
  submission: { format: string; example: string };
};

const fieldKinds: FieldKind[] = ["text", "textarea", "code", "integer", "bigint", "address", "hex", "select"];

export const manifestSchema = z.object({
  name: z.string().trim().min(2).max(60),
  tagline: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).default(""),
  modes: z.array(z.enum(["first", "best"])).min(1),
  scoreLabel: z.string().trim().max(40).default("score"),
  fields: z
    .array(
      z.object({
        key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/),
        label: z.string().trim().min(1).max(80),
        kind: z.enum(fieldKinds as [FieldKind, ...FieldKind[]]),
        help: z.string().max(240).optional(),
        placeholder: z.string().max(400).optional(),
        optional: z.boolean().optional(),
        options: z.array(z.object({ value: z.string().max(80), label: z.string().max(80) })).max(32).optional(),
        rows: z.number().int().min(1).max(30).optional(),
      }),
    )
    .max(16),
  submission: z.object({ format: z.string().max(400), example: z.string().max(400) }),
});

/** Validates params against a manifest's fields: every value is stored as a string. */
export function parseByFields(fields: Field[], raw: unknown): Parsed<Record<string, string>> {
  if (!raw || typeof raw !== "object") return fail("_", "Send the settings as an object");
  const input = raw as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const field of fields) {
    const value = input[field.key] == null ? "" : String(input[field.key]).trim();
    if (!value) {
      if (!field.optional) return fail(field.key, `Enter ${field.label.toLowerCase()}`);
      continue;
    }
    if (value.length > 20_000) return fail(field.key, "That value is too long");
    if (field.kind === "integer" && !/^-?\d+$/.test(value)) return fail(field.key, "Enter a whole number");
    if (field.kind === "bigint" && !/^\d+$/.test(value)) return fail(field.key, "Enter a whole number");
    if (field.kind === "address") {
      if (!isAddress(value)) return fail(field.key, "Enter an address");
      out[field.key] = getAddress(value);
      continue;
    }
    if (field.kind === "hex" && !isHex(value)) return fail(field.key, "Use 0x hex");
    if (field.kind === "select" && !field.options?.some((option) => option.value === value)) return fail(field.key, "Choose an option");
    out[field.key] = value;
  }
  return { ok: true, value: out };
}

/** A verifier someone published as WASM. Its module name is the keccak of the WASM bytes, set by the registry. */
export function customVerifier(input: { id: string; wasmKeccak: `0x${string}`; manifest: CustomManifest; author: string }): AttestedVerifier<Record<string, string>, { input: string }> {
  const { manifest } = input;
  return {
    id: input.id,
    runtime: "attested",
    module: `wasm:${input.wasmKeccak}`,
    family: "custom",
    title: manifest.name,
    tagline: manifest.tagline,
    description: manifest.description || `Published by ${input.author}. The Dito verification machine runs its WASM module.`,
    modes: manifest.modes,
    scoreLabel: manifest.scoreLabel,
    fields: manifest.fields,
    submission: manifest.submission,
    parseParams: (raw) => parseByFields(manifest.fields, raw),
    summarize: (params) => Object.entries(params).map(([key, value]) => `${manifest.fields.find((field) => field.key === key)?.label ?? key}: ${value.length > 120 ? `${value.slice(0, 120)}…` : value}`),
    files: () => [],
    parseSubmission: (raw) => fromZod(z.object({ input: z.string().min(1).max(200_000) }).safeParse(raw)),
  };
}

/**
 * The WASM verifier ABI. A module imports nothing and exports:
 *   memory
 *   alloc(len: i32) -> i32
 *   verify(paramsPtr: i32, paramsLen: i32, inputPtr: i32, inputLen: i32) -> i64
 * Params arrive as canonical JSON, the submission's `input` as UTF-8. A result ≥ 0 accepts with that score;
 * a negative result rejects. Without imports the module cannot read clocks, randomness or the network,
 * so the answer never depends on where it runs.
 */
export const wasmAbi = "alloc(len) -> ptr; verify(paramsPtr, paramsLen, inputPtr, inputLen) -> i64 (≥0 score, <0 reject)";
