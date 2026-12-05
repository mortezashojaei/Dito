import {
  bountyStatuses,
  createBountySchema,
  fieldErrors,
  maxBountyJsonChars,
  type Bounty,
  type BountyInput,
  type BountyStatus,
} from "@dito/model";
import { baselineHookSource, decodeBase64, encodeBase64, swapTaskText, textToBytes } from "@dito/verifier";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { authenticateAgent } from "./agent-auth";
import { createOwnerToken, hashOwnerToken, hashesMatch } from "./owner-token";
import type { Env } from "./env";
import { ensureAttempt, submissionArtifact } from "./records";
import { submitArtifact } from "./participation";
import {
  bountyDetail,
  bountyRecord,
  saveCheckout,
  readCheckout,
  completeCheckout,
  type Checkout,
  getBounty,
  getOwnedBounty,
  listBounties,
  readPayload,
} from "./records";
import { chainFor, confirmLiveFunding, confirmLiveRefund, simulateFunding, simulateRefund } from "./settlement";

type AppContext = Context<{ Bindings: Env }>;

const txSchema = z.object({
  txHash: z.string().trim().regex(/^0x[0-9a-fA-F]{64}$/, "Enter a transaction hash"),
});

export function createBountyRoutes(): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();
  routes.get("/", list);
  routes.post("/checkout", prepare);
  routes.get("/checkout/:id", readSession);
  routes.post("/", create);
  routes.get("/:id/submissions/:submissionId", downloadSubmission);
  routes.get("/:id/file", downloadFile);
  routes.post("/:id/refund", refund);
  routes.post("/:id/attempts", startAttempt);
  routes.post("/:id/attempts/:attemptId/submissions", submit);
  routes.get("/:id", read);
  return routes;
}

async function list(c: AppContext): Promise<Response> {
  const status = c.req.query("status");
  if (status && !bountyStatuses.includes(status as BountyStatus)) return c.json({ error: "Unknown bounty status" }, 400);
  const bounties = await listBounties(c.env.DB, status as BountyStatus | undefined);
  return c.json({ bounties });
}

function publicSession(checkout: Checkout) {
  const { bounty, escrowAddress, mode } = checkout;
  return { id: bounty.id, title: bounty.title, rewardAmount: bounty.rewardAmount,
    rewardNetwork: bounty.rewardNetwork, deadline: bounty.deadline,
    verifierAddress: bounty.verifierAddress, escrowAddress, mode };
}

async function prepare(c: AppContext): Promise<Response> {
  const json = await readJson(c);
  if (json instanceof Response) return json;
  const parsed = createBountySchema.safeParse(json);
  if (!parsed.success) return c.json({ error: "Check the highlighted fields", fields: fieldErrors(parsed.error) }, 400);
  const ready = materialize(parsed.data);
  const bytes = decodeBase64(ready.fileBase64);
  if (!bytes) return c.json({ error: "Choose a file", fields: { fileBase64: "Choose a file" } }, 400);
  const chain = chainFor(c.env, ready.rewardNetwork);
  if (!chain.ready || !chain.verifierAddress || !chain.escrowAddress) {
    return c.json({ error: `${ready.rewardNetwork === "hedera-testnet" ? "Hedera" : "Sepolia"} escrow is not configured.` }, 503);
  }
  const token = createOwnerToken();
  const checkout: Checkout = {
    bounty: bountyRecord(crypto.randomUUID(), ready, bytes.byteLength, chain.verifierAddress),
    fileBase64: ready.fileBase64, tokenHash: await hashOwnerToken(token),
    escrowAddress: chain.escrowAddress, mode: chain.mode,
  };
  await saveCheckout(c.env.DB, checkout);
  return c.json({ session: publicSession(checkout), token }, 201);
}

async function authorizedSession(c: AppContext, id: string): Promise<Checkout | Response> {
  const checkout = await readCheckout(c.env.DB, id);
  if (!checkout) return c.json({ error: "Payment session not found." }, 404);
  const token = readBearer(c);
  if (!token) return c.json({ error: "Payment session token required." }, 401);
  if (!hashesMatch(await hashOwnerToken(token), checkout.tokenHash)) return c.json({ error: "Invalid payment session token." }, 403);
  return checkout;
}

async function readSession(c: AppContext): Promise<Response> {
  const checkout = await authorizedSession(c, c.req.param("id") ?? "");
  if (checkout instanceof Response) return checkout;
  return c.json({ session: { ...publicSession(checkout), completed: Boolean(await getBounty(c.env.DB, checkout.bounty.id)) } });
}

async function create(c: AppContext): Promise<Response> {
  const json = await readJson(c);
  if (json instanceof Response) return json;
  const parsed = z.object({ sessionId: z.string().uuid(), txHash: txSchema.shape.txHash.optional() }).safeParse(json);
  if (!parsed.success) return c.json({ error: "Prepare a payment session and confirm payment to publish." }, 400);
  const checkout = await authorizedSession(c, parsed.data.sessionId);
  if (checkout instanceof Response) return checkout;
  const existing = await bountyDetail(c.env.DB, checkout.bounty.id);
  if (existing) return c.json({ bounty: existing }, 200);
  const chain = chainFor(c.env, checkout.bounty.rewardNetwork);
  if (chain.mode !== checkout.mode) return c.json({ error: "The payment network configuration changed." }, 409);
  if (chain.mode !== "memory" && !parsed.data.txHash) return c.json({ error: "Payment is required to publish." }, 402);
  if (chain.mode === "memory" && Date.parse(checkout.bounty.deadline) <= Date.now()) {
    return c.json({ error: "The payment session deadline has passed." }, 409);
  }
  const proof = chain.mode === "memory"
    ? await simulateFunding(c.env, checkout.bounty)
    : await confirmLiveFunding(c.env, checkout.bounty, parsed.data.txHash as `0x${string}`, checkout.escrowAddress);
  if (!proof.ok) return c.json({ error: proof.reason }, proof.reason.includes("not on") ? 425 : proof.reason === "The funding transaction failed." ? 422 : 400);
  await completeCheckout(c.env.DB, checkout, proof);
  return c.json({ bounty: await bountyDetail(c.env.DB, checkout.bounty.id) }, 201);
}

async function read(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const bounty = await bountyDetail(c.env.DB, id);
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  return c.json({ bounty });
}

async function refund(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const bounty = await getBounty(c.env.DB, id);
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  const chain = chainFor(c.env, bounty.rewardNetwork);
  const json = await readJson(c);
  const result = chain.mode === "memory" ? await refundLocally(c, bounty) : await refundOnChain(c, bounty, json);
  if (result) return result;
  return c.json({ bounty: await bountyDetail(c.env.DB, bounty.id) });
}

async function startAttempt(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const raw = await c.req.text();
  const agent = await authenticateAgent(c, raw);
  if (agent instanceof Response) return agent;
  const bounty = await getBounty(c.env.DB, id);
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
  if (typeof json.artifactBase64 !== "string") return c.json({ error: "Send the submission as base64." }, 400);
  const result = await submitArtifact(c.env, {
    bountyId: id,
    attemptId,
    agentAddress: agent.address,
    agentName: agent.name,
    artifactBase64: json.artifactBase64,
  });
  return c.json(result.body, result.status as 200);
}

async function downloadFile(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const bounty = await getBounty(c.env.DB, id);
  const bytes = bounty?.task ? await readPayload(c.env.DB, id) : null;
  if (!bounty?.task || !bytes) return c.json({ error: "This bounty has no file." }, 404);
  const filename = attachmentName(bounty.task.fileName);
  return new Response(bytes, {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="${filename}"`,
    },
  });
}

function attachmentName(name: string): string {
  const safe = name.replace(/[^\w.\- ]+/g, "_").trim().slice(0, 180);
  return safe || "file";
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
  const allowed = await owned(c, bounty.id);
  if (allowed instanceof Response) return allowed;
  const result = await simulateRefund(c.env, bounty);
  if (!result.ok) return c.json({ error: result.reason }, 409);
  return null;
}

async function refundOnChain(c: AppContext, bounty: Bounty, json: unknown): Promise<Response | null> {
  const parsed = txSchema.safeParse(json);
  if (!parsed.success) return c.json({ error: "Enter the refund transaction hash." }, 400);
  const result = await confirmLiveRefund(c.env, bounty, parsed.data.txHash as `0x${string}`);
  if (!result.ok) return c.json({ error: result.reason }, result.reason.includes("not on") ? 425 : result.reason === "The refund transaction failed." ? 422 : 400);
  return null;
}

async function owned(c: AppContext, id = c.req.param("id")): Promise<NonNullable<Awaited<ReturnType<typeof getOwnedBounty>>> | Response> {
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const existing = await getOwnedBounty(c.env.DB, id);
  if (!existing) return c.json({ error: "Bounty not found" }, 404);
  const token = readBearer(c);
  if (!token) return c.json({ error: "Use the browser that created this bounty" }, 401);
  if (!hashesMatch(await hashOwnerToken(token), existing.ownerTokenHash)) {
    return c.json({ error: "This browser cannot manage this bounty" }, 403);
  }
  return existing;
}

async function readJson(c: AppContext): Promise<unknown | Response> {
  const text = await c.req.text();
  if (text.length > maxBountyJsonChars) return c.json({ error: "That bounty is too large" }, 413);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return c.json({ error: "Send the bounty as JSON" }, 400);
  }
}

function materialize<T extends BountyInput>(input: T): T & { fileName: string; fileBase64: string; targetBytes: number } {
  if (input.verifier === "swap") {
    return { ...input, fileName: "swap.json", fileBase64: encodeBase64(textToBytes(swapTaskText())), targetBytes: 1 };
  }
  if (input.verifier === "hook") {
    return {
      ...input,
      fileName: "BaselineHook.sol",
      fileBase64: encodeBase64(textToBytes(baselineHookSource)),
      targetBytes: input.targetBytes ?? 1,
    };
  }
  return { ...input, fileName: input.fileName, fileBase64: input.fileBase64 ?? "", targetBytes: input.targetBytes ?? 0 };
}

function readBearer(c: AppContext): string | null {
  const header = c.req.header("authorization");
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) return null;
  return token;
}
