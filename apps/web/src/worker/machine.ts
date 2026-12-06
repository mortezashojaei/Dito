import { decodeAttestorSpec } from "@dito/chain";
import { Hono, type Context } from "hono";
import type { MachineView } from "@dito/model";
import { getAddress, isHex, type Hex } from "viem";
import { z } from "zod";
import { authenticateMachine, machineAddress } from "./agent-auth";
import { resolveVerifier } from "./catalog";
import { readNetwork } from "./chains";
import type { Env } from "./env";
import { recordVerdict } from "./flows";
import { machineStatus, type BountyRow, type SubmissionRow } from "./store";
import { wakeAgents } from "./wake";

type AppContext = Context<{ Bindings: Env }>;

const verdictSchema = z.object({
  submissionId: z.string().uuid(),
  pass: z.boolean(),
  score: z.string().regex(/^\d+$/).nullable().optional(),
  reason: z.string().max(2000).nullable().optional(),
  signature: z.string().refine((value) => isHex(value)).nullable().optional(),
});

export function createMachineRoutes(): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();
  routes.get("/", status);
  routes.get("/work", work);
  routes.post("/verdicts", verdict);
  return routes;
}

/** Who the verification machine is and whether it has checked in recently. Public. */
async function status(c: AppContext): Promise<Response> {
  const address = await machineAddress(c.env);
  const machine: MachineView = { address, ...(await machineStatus(c.env.DB, address)) };
  return c.json({ machine });
}

/**
 * Everything the machine needs to check pending work it has not judged yet. The data is public,
 * but the request is signed so the app can show whether the machine is online.
 */
async function work(c: AppContext): Promise<Response> {
  const machine = await authenticateMachine(c, "");
  if (machine instanceof Response) return machine;
  const address = machine.address;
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
  const machine = await authenticateMachine(c, raw);
  if (machine instanceof Response) return machine;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return c.json({ error: "Send the verdict as JSON" }, 400);
  }
  const parsed = verdictSchema.safeParse(json);
  if (!parsed.success) return c.json({ error: "Check the verdict." }, 400);
  const result = await recordVerdict(c.env, machine, {
    submissionId: parsed.data.submissionId,
    pass: parsed.data.pass,
    score: parsed.data.score ?? null,
    reason: parsed.data.reason ?? null,
    signature: (parsed.data.signature as Hex | null | undefined) ?? null,
  });
  if (!result.ok) return c.json({ error: result.error }, result.status as 400);
  wakeAgents(c, result.value.bounty_id);
  return c.json({ submission: { id: result.value.id, status: result.value.status } });
}
