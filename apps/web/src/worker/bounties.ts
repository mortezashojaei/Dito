import {
  bountyDraftInputSchema,
  fieldErrors,
  type Bounty,
  type BountyDraftInput,
  type RewardNetwork,
  type VerifierKind,
} from "@dito/model";
import { Hono, type Context } from "hono";
import { createEditToken, hashEditToken, hashesMatch } from "./edit-token";
import type { Env } from "./env";

const bountyColumns = `id, title, requirements, inputs, acceptance_criteria, reward_amount, reward_network,
  verifier_kind, verifier_name, verifier_details, deadline, status, created_at, updated_at`;

type BountyRow = {
  id: string;
  title: string;
  requirements: string;
  inputs: string;
  acceptance_criteria: string;
  reward_amount: string;
  reward_network: RewardNetwork;
  verifier_kind: VerifierKind;
  verifier_name: string;
  verifier_details: string;
  deadline: string;
  status: string;
  created_at: string;
  updated_at: string;
};

type AppContext = Context<{ Bindings: Env }>;

export function createBountyRoutes(): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();
  routes.get("/", listBounties);
  routes.post("/", createBounty);
  routes.get("/:id", readBounty);
  routes.patch("/:id", updateBounty);
  return routes;
}

async function listBounties(c: AppContext): Promise<Response> {
  const { results } = await c.env.DB.prepare(
    `SELECT ${bountyColumns} FROM bounties ORDER BY updated_at DESC, id DESC LIMIT 100`,
  ).all<BountyRow>();
  return c.json({ bounties: results.map(toBounty) });
}

async function createBounty(c: AppContext): Promise<Response> {
  const draft = await readDraft(c);
  if (draft instanceof Response) return draft;

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const editToken = createEditToken();
  const bounty = toStoredBounty(id, draft, now, now);
  const saved = await insertBounty(c.env.DB, bounty, await hashEditToken(editToken));
  if (!saved) return c.json({ error: "Couldn't save this draft" }, 500);
  return c.json({ bounty, editToken }, 201);
}

async function readBounty(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const bounty = await findBounty(c.env.DB, id);
  if (!bounty) return c.json({ error: "Bounty not found" }, 404);
  return c.json({ bounty });
}

async function updateBounty(c: AppContext): Promise<Response> {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "Bounty not found" }, 404);
  const existing = await findRow(c.env.DB, id);
  if (!existing) return c.json({ error: "Bounty not found" }, 404);

  const token = readBearer(c);
  if (!token) return c.json({ error: "This draft can be edited from the browser that created it" }, 401);
  if (!hashesMatch(await hashEditToken(token), existing.edit_token_hash)) {
    return c.json({ error: "This browser can't edit this draft" }, 403);
  }

  const draft = await readDraft(c);
  if (draft instanceof Response) return draft;

  const bounty = toStoredBounty(existing.id, draft, existing.created_at, new Date().toISOString());
  const saved = await updateRow(c.env.DB, bounty);
  if (!saved) return c.json({ error: "Couldn't save this draft" }, 500);
  return c.json({ bounty });
}

async function readDraft(c: AppContext): Promise<BountyDraftInput | Response> {
  const text = await c.req.text();
  if (text.length > 64_000) return c.json({ error: "That bounty is too large" }, 413);

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return c.json({ error: "Send the bounty as JSON" }, 400);
  }

  const parsed = bountyDraftInputSchema.safeParse(json);
  if (!parsed.success) {
    return c.json({ error: "Check the highlighted fields", fields: fieldErrors(parsed.error) }, 400);
  }
  return parsed.data;
}

function readBearer(c: AppContext): string | null {
  const header = c.req.header("authorization");
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) return null;
  return token;
}

function toStoredBounty(id: string, draft: BountyDraftInput, createdAt: string, updatedAt: string): Bounty {
  return {
    ...draft,
    deadline: new Date(draft.deadline).toISOString(),
    id,
    status: "draft",
    createdAt,
    updatedAt,
  };
}

function toBounty(row: BountyRow): Bounty {
  return {
    id: row.id,
    title: row.title,
    requirements: row.requirements,
    inputs: row.inputs,
    acceptanceCriteria: row.acceptance_criteria,
    rewardAmount: row.reward_amount,
    rewardNetwork: row.reward_network,
    verifier: {
      kind: row.verifier_kind,
      name: row.verifier_name,
      details: row.verifier_details,
    },
    deadline: row.deadline,
    status: "draft",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function findBounty(db: D1Database, id: string): Promise<Bounty | null> {
  if (id.length > 80) return null;
  const row = await db
    .prepare(`SELECT ${bountyColumns} FROM bounties WHERE id = ?`)
    .bind(id)
    .first<BountyRow>();
  return row ? toBounty(row) : null;
}

async function findRow(db: D1Database, id: string): Promise<(BountyRow & { edit_token_hash: string }) | null> {
  if (id.length > 80) return null;
  return db
    .prepare(`SELECT ${bountyColumns}, edit_token_hash FROM bounties WHERE id = ?`)
    .bind(id)
    .first<BountyRow & { edit_token_hash: string }>();
}

async function insertBounty(db: D1Database, bounty: Bounty, editTokenHash: string): Promise<boolean> {
  try {
    await db
      .prepare(
        `INSERT INTO bounties (
          id, title, requirements, inputs, acceptance_criteria, reward_amount, reward_network,
          verifier_kind, verifier_name, verifier_details, deadline, status, created_at, updated_at, edit_token_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
      )
      .bind(
        bounty.id,
        bounty.title,
        bounty.requirements,
        bounty.inputs,
        bounty.acceptanceCriteria,
        bounty.rewardAmount,
        bounty.rewardNetwork,
        bounty.verifier.kind,
        bounty.verifier.name,
        bounty.verifier.details,
        bounty.deadline,
        bounty.createdAt,
        bounty.updatedAt,
        editTokenHash,
      )
      .run();
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

async function updateRow(db: D1Database, bounty: Bounty): Promise<boolean> {
  try {
    const result = await db
      .prepare(
        `UPDATE bounties SET
          title = ?, requirements = ?, inputs = ?, acceptance_criteria = ?, reward_amount = ?, reward_network = ?,
          verifier_kind = ?, verifier_name = ?, verifier_details = ?, deadline = ?, updated_at = ?
        WHERE id = ? AND status = 'draft'`,
      )
      .bind(
        bounty.title,
        bounty.requirements,
        bounty.inputs,
        bounty.acceptanceCriteria,
        bounty.rewardAmount,
        bounty.rewardNetwork,
        bounty.verifier.kind,
        bounty.verifier.name,
        bounty.verifier.details,
        bounty.deadline,
        bounty.updatedAt,
        bounty.id,
      )
      .run();
    return (result.meta.changes ?? 0) > 0;
  } catch (error) {
    console.error(error);
    return false;
  }
}
