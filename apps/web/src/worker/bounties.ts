import { bountyKey, commitmentOf, deadlineSeconds, encodeAttestorSpec, modeIndex } from "@dito/chain";
import { checkoutSchema, fieldErrors, maxBlobBytes, maxBountyJsonChars, type BountyDetail, type BountyStatus, type CheckoutSession } from "@dito/model";
import { moduleHash, paramsHash, sha256Hex, decodeBase64, type VerifierDefinition } from "@dito/verifiers";
import { Hono, type Context } from "hono";
import { getAddress, isAddress, isHex, keccak256, type Hex } from "viem";
import { z } from "zod";
import { authenticateAgent } from "./agent-auth";
import { resolveVerifier } from "./catalog";
import { readNetwork } from "./chains";
import type { Env } from "./env";
import { confirmLiveFunding, memoryFund } from "./escrow";
import { attestedProof, closeLocally, submitWork, syncBounty } from "./flows";
import { createOwnerToken, hashesMatch, hashOwnerToken } from "./owner-token";
import {
  addEvent,
  blobsExist,
  bountyView,
  getBountyRow,
  insertBounty,
  listAttestors,
  listBountyRows,
  listEvents,
  readBlob,
  saveBlob,
  submissionsFor,
  submissionViews,
  type BountyRow,
} from "./store";

type AppContext = Context<{ Bindings: Env }>;

type CheckoutRecord = { session: CheckoutSession; row: Omit<BountyRow, "requester" | "fund_tx" | "fund_block" | "created_at" | "updated_at"> };

export function createBountyRoutes(): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();
  routes.get("/", list);
  routes.post("/checkout", checkout);
  routes.get("/checkout/:id", readCheckout);
  routes.post("/", confirm);
  routes.get("/:id", read);
  routes.post("/:id/submissions", submit);
  routes.post("/:id/encode", encode);
  routes.post("/:id/sync", sync);
  routes.post("/:id/finalize", finalize);
  routes.post("/:id/refund", refund);
  return routes;
}

export function createBlobRoutes(): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();
  routes.post("/", async (c) => {
    const body = await c.req.json<{ name?: unknown; base64?: unknown }>().catch(() => null);
    if (!body || typeof body.name !== "string" || typeof body.base64 !== "string") return c.json({ error: "Send { name, base64 }" }, 400);
    const bytes = decodeBase64(body.base64, maxBlobBytes);
    if (!bytes || bytes.byteLength === 0) return c.json({ error: "That file is empty or not base64." }, 400);
    if (bytes.byteLength > maxBlobBytes) return c.json({ error: `Keep each file under ${maxBlobBytes / 1024} KB.` }, 413);
    const name = body.name.replace(/[^\w.\- ]+/g, "_").trim().slice(0, 180) || "file";
    const sha256 = await sha256Hex(bytes);
    await saveBlob(c.env.DB, { sha256, name, size: bytes.byteLength, base64: body.base64 });
    return c.json({ file: { name, sha256, size: bytes.byteLength } }, 201);
  });
  routes.get("/:sha256", async (c) => {
    const blob = await readBlob(c.env.DB, c.req.param("sha256") ?? "");
    if (!blob) return c.json({ error: "File not found" }, 404);
    return new Response(decodeBase64(blob.base64, maxBlobBytes), {
      headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${blob.name}"`, "cache-control": "public, max-age=31536000, immutable" },
    });
  });
  return routes;
}

async function describe(c: AppContext, row: BountyRow) {
  const verifier = await resolveVerifier(c.env.DB, row.verifier_id);
  const params = JSON.parse(row.params_json) as never;
  return bountyView(row, {
    verifierTitle: verifier?.title ?? row.verifier_id,
    family: verifier?.family ?? "custom",
    summary: verifier ? verifier.summarize(params) : [],
  });
}

async function list(c: AppContext): Promise<Response> {
  const status = c.req.query("status") as BountyStatus | undefined;
  if (status && !["open", "paid", "refunded"].includes(status)) return c.json({ error: "Unknown status" }, 400);
  const rows = await listBountyRows(c.env.DB, status);
  return c.json({ bounties: await Promise.all(rows.map((row) => describe(c, row))) });
}

async function read(c: AppContext): Promise<Response> {
  const row = await getBountyRow(c.env.DB, c.req.param("id") ?? "");
  if (!row) return c.json({ error: "Bounty not found" }, 404);
  const verifier = await resolveVerifier(c.env.DB, row.verifier_id);
  const detail: BountyDetail = {
    ...(await describe(c, row)),
    scoreLabel: verifier?.scoreLabel ?? "score",
    submissions: await submissionViews(c.env.DB, await submissionsFor(c.env.DB, row.id)),
    events: await listEvents(c.env.DB, row.id),
  };
  return c.json({ bounty: detail });
}

async function readJson(c: AppContext): Promise<unknown | Response> {
  const text = await c.req.text();
  if (text.length > maxBountyJsonChars) return c.json({ error: "That request is too large" }, 413);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return c.json({ error: "Send JSON" }, 400);
  }
}

function prefixed(errors: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(errors).map(([key, value]) => [`params.${key}`, value]));
}

/** Validates the offer, fixes every on-chain term, and returns what the wallet must fund. Creates no bounty. */
async function checkout(c: AppContext): Promise<Response> {
  const json = await readJson(c);
  if (json instanceof Response) return json;
  const parsed = checkoutSchema.safeParse(json);
  if (!parsed.success) return c.json({ error: "Check the highlighted fields", fields: fieldErrors(parsed.error) }, 400);
  const input = parsed.data;
  const verifier = await resolveVerifier(c.env.DB, input.verifierId);
  if (!verifier) return c.json({ error: "Choose a verifier", fields: { verifierId: "Unknown verifier" } }, 400);
  if (!verifier.modes.includes(input.mode)) return c.json({ error: `${verifier.title} does not support that winning rule.`, fields: { mode: "Not supported" } }, 400);
  const params = verifier.parseParams(input.params);
  if (!params.ok) return c.json({ error: "Check the verifier settings", fields: prefixed(params.errors) }, 400);

  const runtime = readNetwork(c.env, input.network);
  if (!runtime.ready || !runtime.deployment) return c.json({ error: `Dito is not deployed on ${input.network} yet.` }, 503);

  const built = await buildSpec(c, verifier, params.value, input);
  if (built instanceof Response) return built;

  const id = crypto.randomUUID();
  const key = bountyKey(id);
  const token = createOwnerToken();
  const deadline = new Date(Date.parse(input.deadline)).toISOString();
  const deadlineSec = deadlineSeconds(deadline);
  const session: CheckoutSession = {
    id: crypto.randomUUID(),
    bountyId: id,
    bountyKey: key,
    title: input.title,
    network: input.network,
    chainMode: runtime.mode,
    chainId: runtime.chainId,
    escrowAddress: runtime.deployment.escrow,
    verifierAddress: built.verifierAddress,
    specHash: keccak256(built.spec),
    rewardAmount: input.rewardAmount,
    deadline,
    deadlineSeconds: deadlineSec,
    revealWindow: input.revealWindow,
    mode: input.mode,
    commitRequired: built.commitRequired,
  };
  const record: CheckoutRecord = {
    session,
    row: {
      id,
      bounty_key: key,
      title: input.title,
      description: input.description,
      verifier_id: verifier.id,
      runtime: verifier.runtime,
      params_json: JSON.stringify(params.value),
      spec_hex: built.spec,
      spec_hash: session.specHash,
      verifier_address: built.verifierAddress,
      attestors_json: built.attestors ? JSON.stringify(built.attestors) : null,
      threshold: built.threshold,
      mode: input.mode,
      commit_required: built.commitRequired ? 1 : 0,
      reveal_window: input.revealWindow,
      network: input.network,
      chain_mode: runtime.mode,
      escrow_address: runtime.deployment.escrow,
      reward_amount: input.rewardAmount,
      deadline,
      closes_at: new Date((deadlineSec + input.revealWindow) * 1000).toISOString(),
      status: "open",
      owner_token_hash: await hashOwnerToken(token),
      best_solver: null,
      best_score: null,
      best_submission_id: null,
      settle_tx: null,
    },
  };
  await c.env.DB.prepare("INSERT INTO checkouts (id, token_hash, data, created_at) VALUES (?, ?, ?, ?)")
    .bind(session.id, record.row.owner_token_hash, JSON.stringify(record), new Date().toISOString())
    .run();
  return c.json({ session, token }, 201);
}

async function buildSpec(
  c: AppContext,
  verifier: VerifierDefinition,
  params: unknown,
  input: { attestors?: string[]; threshold?: number; commitRequired?: boolean; network: "sepolia" | "hedera-testnet" },
): Promise<{ spec: Hex; verifierAddress: string; attestors: string[] | null; threshold: number | null; commitRequired: boolean } | Response> {
  const deployment = readNetwork(c.env, input.network).deployment!;
  if (verifier.runtime === "onchain") {
    // Proofs sit in the mempool before they land, so commit-reveal is on unless the requester turns it off.
    return { spec: verifier.encodeSpec(params), verifierAddress: deployment.checkers[verifier.checker], attestors: null, threshold: null, commitRequired: input.commitRequired ?? true };
  }
  const files = verifier.files(params);
  if (files.length && !(await blobsExist(c.env.DB, files.map((file) => file.sha256)))) {
    return c.json({ error: "Upload the files first.", fields: { "params.files": "Upload the files first" } }, 400);
  }
  const registered = await listAttestors(c.env.DB);
  const requested = input.attestors?.length ? input.attestors : registered.map((attestor) => attestor.address);
  if (!requested.length) return c.json({ error: "No attestors are registered yet.", fields: { attestors: "Choose at least one attestor" } }, 400);
  if (!requested.every((address) => isAddress(address))) return c.json({ error: "Check the attestors", fields: { attestors: "Use attestor addresses" } }, 400);
  const attestors = [...new Set(requested.map((address) => getAddress(address)))];
  const threshold = input.threshold ?? (attestors.length <= 2 ? attestors.length : Math.floor(attestors.length / 2) + 1);
  if (threshold > attestors.length) return c.json({ error: "The threshold is above the number of attestors.", fields: { threshold: "Too high" } }, 400);
  const spec = encodeAttestorSpec({ attestors, threshold, moduleHash: moduleHash(verifier.module), paramsHash: paramsHash(params) });
  return { spec, verifierAddress: deployment.attestorSet, attestors, threshold, commitRequired: false };
}

async function loadCheckout(c: AppContext, id: string): Promise<CheckoutRecord | Response> {
  const row = await c.env.DB.prepare("SELECT token_hash, data FROM checkouts WHERE id = ?").bind(id).first<{ token_hash: string; data: string }>();
  if (!row) return c.json({ error: "Checkout not found." }, 404);
  const token = bearer(c);
  if (!token) return c.json({ error: "Checkout token required." }, 401);
  if (!hashesMatch(await hashOwnerToken(token), row.token_hash)) return c.json({ error: "Invalid checkout token." }, 403);
  return JSON.parse(row.data) as CheckoutRecord;
}

async function readCheckout(c: AppContext): Promise<Response> {
  const record = await loadCheckout(c, c.req.param("id") ?? "");
  if (record instanceof Response) return record;
  return c.json({ session: { ...record.session, completed: Boolean(await getBountyRow(c.env.DB, record.session.bountyId)) } });
}

/** Publishes the bounty once the escrow holds the reward on exactly the checkout's terms. */
async function confirm(c: AppContext): Promise<Response> {
  const json = await readJson(c);
  if (json instanceof Response) return json;
  const parsed = z.object({ sessionId: z.string().uuid(), txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional() }).safeParse(json);
  if (!parsed.success) return c.json({ error: "Send the checkout id and funding transaction." }, 400);
  const record = await loadCheckout(c, parsed.data.sessionId);
  if (record instanceof Response) return record;
  const existing = await getBountyRow(c.env.DB, record.session.bountyId);
  if (existing) return c.json({ bounty: await describe(c, existing) }, 200);

  const runtime = readNetwork(c.env, record.session.network);
  if (runtime.mode !== record.session.chainMode) return c.json({ error: "The network configuration changed." }, 409);
  let funding: { txHash: string; requester: string; block: string | null };
  if (runtime.mode === "memory") {
    if (Date.parse(record.session.deadline) <= Date.now()) return c.json({ error: "The deadline has passed." }, 409);
    const local = await memoryFund(c.env.DB, record.session);
    funding = { ...local, block: null };
  } else {
    if (!parsed.data.txHash) return c.json({ error: "Fund the escrow to publish." }, 402);
    const proof = await confirmLiveFunding(runtime, record.session, parsed.data.txHash as Hex);
    if (!proof.ok) return c.json({ error: proof.reason }, proof.status as 400);
    funding = { txHash: parsed.data.txHash.toLowerCase(), requester: proof.requester, block: proof.block };
  }
  const now = new Date().toISOString();
  await insertBounty(c.env.DB, { ...record.row, requester: funding.requester, fund_tx: funding.txHash, fund_block: funding.block, created_at: now, updated_at: now });
  await addEvent(c.env.DB, {
    bountyId: record.row.id,
    kind: "funded",
    summary: `${record.row.reward_amount} locked in escrow.`,
    txHash: funding.txHash,
    dedupe: `funded:${record.row.id}`,
  });
  return c.json({ bounty: await describe(c, (await getBountyRow(c.env.DB, record.row.id))!) }, 201);
}

async function submit(c: AppContext): Promise<Response> {
  const raw = await c.req.text();
  if (raw.length > 1_200_000) return c.json({ error: "Keep submissions under 800 KB" }, 413);
  const agent = await authenticateAgent(c, raw);
  if (agent instanceof Response) return agent;
  const bounty = await getBountyRow(c.env.DB, c.req.param("id") ?? "");
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  let json: { data?: unknown };
  try {
    json = JSON.parse(raw) as { data?: unknown };
  } catch {
    return c.json({ error: "Send { data }" }, 400);
  }
  const result = await submitWork(c.env, bounty, agent, json.data);
  if (!result.ok) return c.json({ error: result.error, fields: result.fields }, result.status as 400);
  const [view] = await submissionViews(c.env.DB, [result.value]);
  return c.json({ submission: view }, (result.status ?? 201) as 201);
}

/** Turns a solution into the exact bytes the escrow expects, checks it with the TypeScript mirror, and gives the commitment. */
async function encode(c: AppContext): Promise<Response> {
  const bounty = await getBountyRow(c.env.DB, c.req.param("id") ?? "");
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  const verifier = await resolveVerifier(c.env.DB, bounty.verifier_id);
  if (!verifier || verifier.runtime !== "onchain") return c.json({ error: "Only on-chain bounties take raw proofs." }, 400);
  const json = await readJson(c);
  if (json instanceof Response) return json;
  const body = z.object({ solution: z.unknown(), solver: z.string().refine((value) => isAddress(value)).optional(), salt: z.string().refine((value) => isHex(value) && value.length === 66).optional() }).safeParse(json);
  if (!body.success) return c.json({ error: "Send { solution, solver?, salt? }" }, 400);
  const solution = verifier.parseSolution(body.data.solution);
  if (!solution.ok) return c.json({ error: "Check the solution", fields: solution.errors }, 400);
  const proof = verifier.encodeProof(solution.value);
  const preview = verifier.check(JSON.parse(bounty.params_json) as never, solution.value);
  const commitment = body.data.solver && body.data.salt ? commitmentOf(bounty.bounty_key as Hex, getAddress(body.data.solver), proof, body.data.salt as Hex) : null;
  return c.json({
    escrow: bounty.escrow_address,
    bountyKey: bounty.bounty_key,
    spec: bounty.spec_hex,
    proof,
    commitment,
    commitRequired: bounty.commit_required === 1,
    preview: preview.ok ? { ok: true, score: preview.score.toString() } : preview,
  });
}

async function sync(c: AppContext): Promise<Response> {
  const bounty = await getBountyRow(c.env.DB, c.req.param("id") ?? "");
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  const body = (await c.req.json<{ txHash?: string }>().catch(() => ({}))) as { txHash?: string };
  const txHash = body.txHash && /^0x[0-9a-fA-F]{64}$/.test(body.txHash) ? (body.txHash as Hex) : undefined;
  await syncBounty(c.env, bounty, txHash);
  return c.json({ bounty: await describe(c, (await getBountyRow(c.env.DB, bounty.id))!) });
}

async function finalize(c: AppContext): Promise<Response> {
  const bounty = await getBountyRow(c.env.DB, c.req.param("id") ?? "");
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  if (bounty.chain_mode === "memory") {
    const result = await closeLocally(c.env, bounty, "finalize");
    if (!result.ok) return c.json({ error: result.error }, result.status as 409);
  } else {
    const body = (await c.req.json<{ txHash?: string }>().catch(() => ({}))) as { txHash?: string };
    await syncBounty(c.env, bounty, body.txHash as Hex | undefined);
  }
  return c.json({ bounty: await describe(c, (await getBountyRow(c.env.DB, bounty.id))!) });
}

async function refund(c: AppContext): Promise<Response> {
  const bounty = await getBountyRow(c.env.DB, c.req.param("id") ?? "");
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  if (bounty.chain_mode === "memory") {
    const token = bearer(c);
    if (!token || !hashesMatch(await hashOwnerToken(token), bounty.owner_token_hash)) return c.json({ error: "Use the browser that created this bounty." }, 403);
    const result = await closeLocally(c.env, bounty, "refund");
    if (!result.ok) return c.json({ error: result.error }, result.status as 409);
  } else {
    const body = (await c.req.json<{ txHash?: string }>().catch(() => ({}))) as { txHash?: string };
    if (!body.txHash || !/^0x[0-9a-fA-F]{64}$/.test(body.txHash)) return c.json({ error: "Send the refund transaction hash." }, 400);
    await syncBounty(c.env, bounty, body.txHash as Hex);
  }
  return c.json({ bounty: await describe(c, (await getBountyRow(c.env.DB, bounty.id))!) });
}

export async function submissionProof(c: AppContext): Promise<Response> {
  const result = await attestedProof(c.env, c.req.param("id") ?? "");
  if (!result.ok) return c.json({ error: result.error }, result.status as 404);
  return c.json(result.value);
}

function bearer(c: AppContext): string | null {
  const [scheme, token] = (c.req.header("authorization") ?? "").split(" ");
  return scheme === "Bearer" && token ? token : null;
}

export { modeIndex };
