import { getAddress, keccak256, toBytes, type Hex } from "viem";
import type { z } from "zod";
import type { Parsed } from "./types";

/** JSON with sorted keys, so the same params always hash the same. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const item = (value as Record<string, unknown>)[key];
      if (item !== undefined) out[key] = sortKeys(item);
    }
    return out;
  }
  return value;
}

export function paramsHash(params: unknown): Hex {
  return keccak256(toBytes(canonicalJson(params)));
}

export function moduleHash(module: string): Hex {
  return keccak256(toBytes(module));
}

export function fromZod<T>(result: z.SafeParseReturnType<unknown, T>): Parsed<T> {
  if (result.success) return { ok: true, value: result.data };
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.length ? String(issue.path[0]) : "_";
    if (!errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

export function fail<T>(key: string, message: string): Parsed<T> {
  return { ok: false, errors: { [key]: message } };
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodeBase64(value: string, maxBytes = 1_000_000): Uint8Array | null {
  if (value.length === 0 || value.length > Math.ceil((maxBytes * 4) / 3) + 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < left.byteLength; index += 1) difference |= left[index]! ^ right[index]!;
  return difference === 0;
}

/** Lines of whitespace- or comma-separated integers, ignoring blanks and # comments. */
export function integerRows(text: string): bigint[][] | null {
  const rows: bigint[][] = [];
  for (const line of text.split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, "").trim();
    if (!clean) continue;
    const parts = clean.split(/[\s,]+/);
    if (!parts.every((part) => /^-?\d+$/.test(part))) return null;
    rows.push(parts.map((part) => BigInt(part)));
  }
  return rows;
}

export function isqrt(value: bigint): bigint {
  if (value < 0n) throw new Error("negative");
  if (value < 2n) return value;
  let y = value;
  let z = (value + 1n) / 2n;
  while (z < y) {
    y = z;
    z = (value / z + z) / 2n;
  }
  return y;
}

/** Binds a piece of attested work to its bounty and payee. The verification machine signs this hash. */
export function submissionHashOf(bountyKey: string, payee: string, data: unknown): Hex {
  return keccak256(toBytes(canonicalJson({ bounty: bountyKey.toLowerCase(), data, payee: getAddress(payee) })));
}
