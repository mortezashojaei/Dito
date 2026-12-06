import type { VerifierView } from "@dito/model";
import { builtinVerifiers, customVerifier, findBuiltin, moduleHash, type CustomManifest, type VerifierDefinition } from "@dito/verifiers";

type CustomRow = { id: string; wasm_keccak: string; author: string; manifest_json: string; created_at: string };

function fromRow(row: CustomRow): VerifierDefinition {
  return customVerifier({ id: row.id, wasmKeccak: row.wasm_keccak as `0x${string}`, author: row.author, manifest: JSON.parse(row.manifest_json) as CustomManifest });
}

export async function resolveVerifier(db: D1Database, id: string): Promise<VerifierDefinition | null> {
  const builtin = findBuiltin(id);
  if (builtin) return builtin;
  const row = await db.prepare("SELECT id, wasm_keccak, author, manifest_json, created_at FROM custom_verifiers WHERE id = ?").bind(id).first<CustomRow>();
  return row ? fromRow(row) : null;
}

export function verifierView(definition: VerifierDefinition, meta: { author?: string | null; createdAt?: string | null } = {}): VerifierView {
  return {
    id: definition.id,
    title: definition.title,
    tagline: definition.tagline,
    description: definition.description,
    family: definition.family,
    runtime: definition.runtime,
    modes: definition.modes,
    scoreLabel: definition.scoreLabel,
    fields: definition.fields,
    submission: definition.submission,
    presets: (definition.presets ?? []).map(({ id, title, note }) => ({ id, title, note })),
    module: definition.runtime === "attested" ? definition.module : null,
    moduleHash: definition.runtime === "attested" ? moduleHash(definition.module) : null,
    checker: definition.runtime === "onchain" ? definition.checker : null,
    author: meta.author ?? null,
    createdAt: meta.createdAt ?? null,
  };
}

export async function listVerifiers(db: D1Database): Promise<VerifierView[]> {
  const { results } = await db.prepare("SELECT id, wasm_keccak, author, manifest_json, created_at FROM custom_verifiers ORDER BY created_at DESC LIMIT 100").all<CustomRow>();
  return [...builtinVerifiers.map((definition) => verifierView(definition)), ...results.map((row) => verifierView(fromRow(row), { author: row.author, createdAt: row.created_at }))];
}

export async function customWasm(db: D1Database, id: string): Promise<Uint8Array | null> {
  const row = await db.prepare("SELECT wasm_base64 FROM custom_verifiers WHERE id = ?").bind(id).first<{ wasm_base64: string }>();
  if (!row) return null;
  return Uint8Array.from(atob(row.wasm_base64), (char) => char.charCodeAt(0));
}
