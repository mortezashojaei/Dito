import { decodeAttestorSpec } from "@dito/chain";
import { Hono, type Context } from "hono";
import { getAddress, isAddress, isHex, type Hex } from "viem";
import { z } from "zod";
import { attestorRegistrationIsValid, authenticateAttestor } from "./agent-auth";
import { resolveVerifier } from "./catalog";
import { readNetwork } from "./chains";
import type { Env } from "./env";
import { recordVerdict } from "./flows";
import { listAttestors, saveAttestor, type BountyRow, type SubmissionRow } from "./store";

type AppContext = Context<{ Bindings: Env }>;

const registerSchema = z.object({
  address: z.string().refine((value) => isAddress(value)),
  name: z.string().trim().min(1).max(48),
  operator: z.string().trim().min(1).max(80),
  runtimes: z.array(z.string().max(40)).max(16).default([]),
  signature: z.string(),
});

const verdictSchema = z.object({
  submissionId: z.string().uuid(),
  pass: z.boolean(),
  score: z.string().regex(/^\d+$/).nullable().optional(),
  reason: z.string().max(2000).nullable().optional(),
  signature: z.string().refine((value) => isHex(value)).nullable().optional(),
});

export function createAttestorRoutes(): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();
  routes.get("/", async (c) => c.json({ attestors: await listAttestors(c.env.DB) }));
  routes.post("/", register);
  routes.get("/:address/work", work);
  routes.post("/verdicts", verdict);
  return routes;
}

async function register(c: AppContext): Promise<Response> {
  const parsed = registerSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Check the attestor registration." }, 400);
  if (!(await attestorRegistrationIsValid(parsed.data))) return c.json({ error: "This attestor signature is not valid" }, 401);
  const address = getAddress(parsed.data.address);
  await saveAttestor(c.env.DB, { address, name: parsed.data.name, operator: parsed.data.operator, runtimes: parsed.data.runtimes });
  return c.json({ attestor: (await listAttestors(c.env.DB)).find((item) => item.address === address) });
}

/** Everything an attestor needs to check pending work it has not judged yet. All of it is public data. */
async function work(c: AppContext): Promise<Response> {
  const raw = c.req.param("address") ?? "";
  if (!isAddress(raw)) return c.json({ error: "Enter an attestor address" }, 400);
  const address = getAddress(raw);
  const { results } = await c.env.DB.prepare(
    `SELECT s.*, b.spec_hex, b.bounty_key, b.verifier_id, b.params_json, b.network, b.verifier_address, b.deadline, b.created_at AS bounty_created_at, b.status AS bounty_status, b.mode, b.best_score
     FROM submissions s JOIN bounties b ON b.id = s.bounty_id
     WHERE s.status = 'pending' AND b.status = 'open' AND b.runtime = 'attested'
       AND NOT EXISTS (SELECT 1 FROM verdicts v WHERE v.submission_id = s.id AND v.attestor = ?)
     ORDER BY s.created_at LIMIT 50`,
  )
    .bind(address)
    .all<SubmissionRow & Pick<BountyRow, "spec_hex" | "bounty_key" | "verifier_id" | "params_json" | "network" | "verifier_address" | "deadline" | "mode" | "best_score"> & { bounty_created_at: string }>();

  const items = [];
  for (const row of results) {
    const set = decodeAttestorSpec(row.spec_hex as Hex);
    if (!set.attestors.some((member) => getAddress(member) === address)) continue;
    const verifier = await resolveVerifier(c.env.DB, row.verifier_id);
    if (!verifier || verifier.runtime !== "attested") continue;
    const runtime = readNetwork(c.env, row.network);
    items.push({
      submissionId: row.id,
      bountyId: row.bounty_id,
      bountyKey: row.bounty_key,
      spec: row.spec_hex,
      escrow: readNetwork(c.env, row.network).deployment?.escrow ?? null,
      chainMode: runtime.mode,
      verifierId: row.verifier_id,
      module: verifier.module,
      moduleHash: set.moduleHash,
      paramsHash: set.paramsHash,
      params: JSON.parse(row.params_json) as unknown,
      data: JSON.parse(row.data_json) as unknown,
      agentAddress: row.agent_address,
      payee: row.payee,
      submissionHash: row.submission_hash,
      submittedAt: row.created_at,
      bountyCreatedAt: row.bounty_created_at,
      deadline: row.deadline,
      network: row.network,
      chainId: runtime.chainId,
      attestorSet: row.verifier_address,
    });
  }
  return c.json({ work: items });
}

async function verdict(c: AppContext): Promise<Response> {
  const raw = await c.req.text();
  const attestor = await authenticateAttestor(c, raw);
  if (attestor instanceof Response) return attestor;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return c.json({ error: "Send the verdict as JSON" }, 400);
  }
  const parsed = verdictSchema.safeParse(json);
  if (!parsed.success) return c.json({ error: "Check the verdict." }, 400);
  const result = await recordVerdict(c.env, attestor, {
    submissionId: parsed.data.submissionId,
    pass: parsed.data.pass,
    score: parsed.data.score ?? null,
    reason: parsed.data.reason ?? null,
    signature: (parsed.data.signature as Hex | null | undefined) ?? null,
  });
  if (!result.ok) return c.json({ error: result.error }, result.status as 400);
  return c.json({ submission: { id: result.value.id, status: result.value.status } });
}
