import { manifestSchema, moduleHash } from "@dito/verifiers";
import { inspectWasm } from "@dito/verifiers/wasm-inspect";
import { Hono, type Context } from "hono";
import { keccak256 } from "viem";
import { authenticateAgent } from "./agent-auth";
import { customWasm, listVerifiers, resolveVerifier, verifierView } from "./catalog";
import type { Env } from "./env";

type AppContext = Context<{ Bindings: Env }>;

export function createVerifierRoutes(): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();
  routes.get("/", async (c) => c.json({ verifiers: await listVerifiers(c.env.DB) }));
  routes.post("/", publish);
  routes.get("/:id/wasm", wasm);
  routes.get("/:id", async (c) => {
    const definition = await resolveVerifier(c.env.DB, c.req.param("id") ?? "");
    if (!definition) return c.json({ error: "Verifier not found" }, 404);
    return c.json({ verifier: verifierView(definition) });
  });
  return routes;
}

/** Anyone registered as an agent can publish a WASM verifier. It becomes usable by every requester. */
async function publish(c: AppContext): Promise<Response> {
  const raw = await c.req.text();
  if (raw.length > 1_200_000) return c.json({ error: "Keep the module under 800 KB" }, 413);
  const author = await authenticateAgent(c, raw);
  if (author instanceof Response) return author;
  let json: { manifest?: unknown; wasmBase64?: unknown };
  try {
    json = JSON.parse(raw) as typeof json;
  } catch {
    return c.json({ error: "Send the verifier as JSON" }, 400);
  }
  const manifest = manifestSchema.safeParse(json.manifest);
  if (!manifest.success) return c.json({ error: "Check the manifest.", issues: manifest.error.issues.slice(0, 5) }, 400);
  if (typeof json.wasmBase64 !== "string") return c.json({ error: "Include the WASM module as base64." }, 400);
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(json.wasmBase64), (char) => char.charCodeAt(0));
  } catch {
    return c.json({ error: "The module is not valid base64." }, 400);
  }
  const shape = inspectWasm(bytes);
  if (typeof shape === "string") return c.json({ error: shape }, 400);
  if (shape.imports > 0) return c.json({ error: "The module must not import anything." }, 400);
  if (!["memory", "alloc", "verify"].every((name) => shape.exports.includes(name))) {
    return c.json({ error: "The module must export memory, alloc and verify." }, 400);
  }
  const wasmKeccak = keccak256(bytes);
  const id = `wasm-${wasmKeccak.slice(2, 14)}`;
  await c.env.DB.prepare("INSERT OR IGNORE INTO custom_verifiers (id, wasm_keccak, author, manifest_json, wasm_base64, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, wasmKeccak, author.address, JSON.stringify(manifest.data), json.wasmBase64, new Date().toISOString())
    .run();
  const definition = await resolveVerifier(c.env.DB, id);
  return c.json({ verifier: definition ? verifierView(definition, { author: author.address }) : null, moduleHash: moduleHash(`wasm:${wasmKeccak}`) }, 201);
}

async function wasm(c: AppContext): Promise<Response> {
  const bytes = await customWasm(c.env.DB, c.req.param("id") ?? "");
  if (!bytes) return c.json({ error: "Module not found" }, 404);
  return new Response(bytes, { headers: { "content-type": "application/wasm", "cache-control": "public, max-age=31536000, immutable" } });
}
