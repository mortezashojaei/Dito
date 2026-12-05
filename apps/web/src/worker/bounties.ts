import {
  bountyDraftInputSchema,
  bountyStatuses,
  compressionPublishSchema,
  fieldErrors,
  type Bounty,
  type BountyDraftInput,
  type BountyStatus,
} from "@dito/model";
import { textToBytes } from "@dito/verifier";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { authenticateAgent } from "./agent-auth";
import { createEditToken, hashEditToken, hashesMatch } from "./edit-token";
import type { Env } from "./env";
import { ensureAttempt, submissionArtifact } from "./records";
import { submitArtifact } from "./participation";
import {
  addPublishedEvent,
  bountyDetail,
  draftRecord,
  getBounty,
  getEditable,
  insertDraft,
  listBounties,
  markPublished,
  updateDraft,
} from "./records";
import { confirmSepoliaFunding, confirmSepoliaRefund, readChain, simulateFunding, simulateRefund } from "./settlement";

type AppContext = Context<{ Bindings: Env }>;

const txSchema = z.object({
  txHash: z.string().trim().regex(/^0x[0-9a-fA-F]{64}$/, "Enter a transaction hash"),
});

export function createBountyRoutes(): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();
  routes.get("/", list);
  routes.post("/", create);
  routes.get("/:id/submissions/:submissionId", downloadSubmission);
  routes.post("/:id/publish", publish);
  routes.post("/:id/funding", fund);
  routes.post("/:id/refund", refund);
  routes.post("/:id/attempts", startAttempt);
  routes.post("/:id/attempts/:attemptId/submissions", submit);
  routes.get("/:id", read);
  routes.patch("/:id", update);
  return routes;
}

async function list(c: AppContext): Promise<Response> {
  const status = c.req.query("status");
  if (status && !bountyStatuses.includes(status as BountyStatus)) return c.json({ error: "Unknown bounty status" }, 400);
  const bounties = await listBounties(c.env.DB, status as BountyStatus | undefined);
  return c.json({ bounties });
}

async function create(c: AppContext): Promise<Response> {
  const draft = await readDraft(c);
  if (draft instanceof Response) return draft;
  const now = new Date().toISOString();
  const bounty = draftRecord(crypto.randomUUID(), draft, now, now);
  const editToken = createEditToken();
  const saved = await insertDraft(c.env.DB, bounty, await hashEditToken(editToken));
  if (!saved) return c.json({ error: "Couldn't save this draft" }, 500);
  return c.json({ bounty, editToken }, 201);
}

async function read(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const bounty = await bountyDetail(c.env.DB, id);
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  return c.json({ bounty });
}

async function update(c: AppContext): Promise<Response> {
  const existing = await editable(c);
  if (existing instanceof Response) return existing;
  if (existing.status !== "draft") return c.json({ error: "Published bounties stay fixed." }, 409);
  const draft = await readDraft(c);
  if (draft instanceof Response) return draft;
  const bounty = draftRecord(existing.id, draft, existing.createdAt, new Date().toISOString());
  const saved = await updateDraft(c.env.DB, bounty);
  if (!saved) return c.json({ error: "Couldn't save this draft" }, 500);
  return c.json({ bounty });
}

async function publish(c: AppContext): Promise<Response> {
  const existing = await editable(c);
  if (existing instanceof Response) return existing;
  if (existing.status !== "draft") return c.json({ error: "Published bounties stay fixed." }, 409);
  if (existing.rewardNetwork !== "sepolia" || existing.verifier.kind !== "deterministic") {
    return c.json({ error: "Only a Sepolia bounty with a deterministic verifier can be funded in this phase." }, 409);
  }
  if (Date.parse(existing.deadline) <= Date.now()) return c.json({ error: "Choose a deadline in the future." }, 409);

  const chain = readChain(c.env);
  if (!chain.ready || !chain.verifierAddress) return c.json({ error: "Sepolia escrow is not configured." }, 503);

  const json = await readJson(c);
  if (json instanceof Response) return json;
  const parsed = compressionPublishSchema.safeParse(json);
  if (!parsed.success) return c.json({ error: "Check the highlighted fields", fields: fieldErrors(parsed.error) }, 400);

  const byteLength = textToBytes(parsed.data.text).byteLength;
  const published = await markPublished(c.env.DB, {
    id: existing.id,
    text: parsed.data.text,
    byteLength,
    targetBytes: parsed.data.targetBytes,
    verifierAddress: chain.verifierAddress,
    updatedAt: new Date().toISOString(),
  });
  if (!published) return c.json({ error: "Couldn't publish this bounty" }, 409);
  await addPublishedEvent(c.env.DB, existing.id);
  const bounty = await bountyDetail(c.env.DB, existing.id);
  return c.json({ bounty });
}

async function fund(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const bounty = await getBounty(c.env.DB, id, false);
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  if (bounty.status !== "published") return c.json({ error: "This bounty is not waiting for funding." }, 409);

  const chain = readChain(c.env);
  if (chain.mode === "memory") {
    const allowed = await editable(c, bounty.id);
    if (allowed instanceof Response) return allowed;
    const result = await simulateFunding(c.env, bounty);
    if (!result.ok) return c.json({ error: result.reason }, 409);
    return c.json({ bounty: await bountyDetail(c.env.DB, bounty.id) });
  }

  const json = await readJson(c);
  if (json instanceof Response) return json;
  const parsed = txSchema.safeParse(json);
  if (!parsed.success) return c.json({ error: "Enter the funding transaction hash." }, 400);
  const result = await confirmSepoliaFunding(c.env, bounty, parsed.data.txHash as `0x${string}`);
  if (!result.ok) return c.json({ error: result.reason }, 400);
  return c.json({ bounty: await bountyDetail(c.env.DB, bounty.id) });
}

async function refund(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const bounty = await getBounty(c.env.DB, id, false);
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  const chain = readChain(c.env);
  const json = await readJson(c);
  const result =
    chain.mode === "memory"
      ? await refundLocally(c, bounty)
      : await refundOnSepolia(c, bounty, json);
  if (result) return result;
  return c.json({ bounty: await bountyDetail(c.env.DB, bounty.id) });
}

async function startAttempt(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const raw = await c.req.text();
  const agent = await authenticateAgent(c, raw);
  if (agent instanceof Response) return agent;
  const bounty = await getBounty(c.env.DB, id, false);
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  if (bounty.status !== "funded") return c.json({ error: "This bounty is not open for attempts." }, 409);
  if (Date.parse(bounty.deadline) <= Date.now()) return c.json({ error: "The deadline has passed." }, 409);
  const attempt = await ensureAttempt(c.env.DB, { bountyId: bounty.id, agentAddress: agent.address, agentName: agent.name });
  return c.json({ attempt }, 201);
}

async function submit(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  const attemptId = c.req.param("attemptId");
  if (!id || !attemptId) return c.json({ error: "Bounty not found" }, 404);
  const raw = await c.req.text();
  const agent = await authenticateAgent(c, raw);
  if (agent instanceof Response) return agent;
  let json: { artifactBase64?: unknown };
  try {
    json = JSON.parse(raw) as { artifactBase64?: unknown };
  } catch {
    return c.json({ error: "Send the submission as JSON" }, 400);
  }
  if (typeof json.artifactBase64 !== "string") return c.json({ error: "Send the gzip file as base64." }, 400);
  const result = await submitArtifact(c.env, {
    bountyId: id,
    attemptId,
    agentAddress: agent.address,
    agentName: agent.name,
    artifactBase64: json.artifactBase64,
  });
  return c.json(result.body, result.status as 200);
}

async function downloadSubmission(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  const submissionId = c.req.param("submissionId");
  if (!id || !submissionId) return c.json({ error: "Submission not found" }, 404);
  const bytes = await submissionArtifact(c.env.DB, id, submissionId);
  if (!bytes) return c.json({ error: "Submission not found" }, 404);
  return new Response(bytes, {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="${submissionId}.bin"`,
    },
  });
}

async function refundLocally(c: AppContext, bounty: Bounty): Promise<Response | null> {
  const allowed = await editable(c, bounty.id);
  if (allowed instanceof Response) return allowed;
  const result = await simulateRefund(c.env, bounty);
  if (!result.ok) return c.json({ error: result.reason }, 409);
  return null;
}

async function refundOnSepolia(c: AppContext, bounty: Bounty, json: unknown): Promise<Response | null> {
  const parsed = txSchema.safeParse(json);
  if (!parsed.success) return c.json({ error: "Enter the refund transaction hash." }, 400);
  const result = await confirmSepoliaRefund(c.env, bounty, parsed.data.txHash as `0x${string}`);
  if (!result.ok) return c.json({ error: result.reason }, 400);
  return null;
}

async function editable(c: AppContext, id = c.req.param("id")): Promise<NonNullable<Awaited<ReturnType<typeof getEditable>>> | Response> {
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const existing = await getEditable(c.env.DB, id);
  if (!existing) return c.json({ error: "Bounty not found" }, 404);
  const token = readBearer(c);
  if (!token) return c.json({ error: "This draft can be edited from the browser that created it" }, 401);
  if (!hashesMatch(await hashEditToken(token), existing.editTokenHash)) {
    return c.json({ error: "This browser can't edit this draft" }, 403);
  }
  return existing;
}

async function readDraft(c: AppContext): Promise<BountyDraftInput | Response> {
  const json = await readJson(c);
  if (json instanceof Response) return json;
  const parsed = bountyDraftInputSchema.safeParse(json);
  if (!parsed.success) return c.json({ error: "Check the highlighted fields", fields: fieldErrors(parsed.error) }, 400);
  return parsed.data;
}

async function readJson(c: AppContext): Promise<unknown | Response> {
  const text = await c.req.text();
  if (text.length > 64_000) return c.json({ error: "That bounty is too large" }, 413);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return c.json({ error: "Send the bounty as JSON" }, 400);
  }
}

function readBearer(c: AppContext): string | null {
  const header = c.req.header("authorization");
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) return null;
  return token;
}
