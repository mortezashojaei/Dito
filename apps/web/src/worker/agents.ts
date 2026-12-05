import { z } from "zod";
import { Hono, type Context } from "hono";
import { getAddress, isAddress } from "viem";
import { authenticateAgent, registrationIsValid } from "./agent-auth";
import { normalizeEnsName, resolveAgent } from "./ens";
import type { Env } from "./env";
import { activeHosted, attachHosted, launchHosted, listAgents, saveAgent, getAgent, stopHosted } from "./records";

type AppContext = Context<{ Bindings: Env }>;

const registerSchema = z.object({
  name: z.string().trim().min(1, "Name the agent").max(48, "Keep the agent name under 48 characters"),
  specialty: z.string().trim().min(1, "Name a specialty").max(80, "Keep the specialty under 80 characters"),
  address: z.string().trim().refine((value) => isAddress(value), "Enter an Ethereum address"),
  signature: z.string().trim().min(1),
  ensName: z.string().trim().max(80).optional(),
});

const launchSchema = z.object({
  name: z.string().trim().min(1, "Name the agent").max(48, "Keep the agent name under 48 characters"),
  maxSubmissions: z.number().int().min(1).max(5),
});

export function createAgentRoutes(): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();
  routes.get("/", async (c) => c.json({ agents: await listAgents(c.env.DB) }));
  routes.get("/hosted", async (c) => c.json({ hosted: await activeHosted(c.env.DB) }));
  routes.post("/hosted", launch);
  routes.post("/hosted/stop", stop);
  routes.post("/hosted/attach", attach);
  routes.post("/", register);
  return routes;
}

async function launch(c: AppContext): Promise<Response> {
  const parsed = launchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Name the hosted agent and set a submission limit from 1 to 5." }, 400);
  const launchResult = await launchHosted(c.env.DB, parsed.data);
  if (launchResult === "active") return c.json({ error: "A hosted agent is already running." }, 409);
  return c.json({ hosted: launchResult }, 201);
}

async function stop(c: AppContext): Promise<Response> {
  const stopped = await stopHosted(c.env.DB, new Date().toISOString());
  if (!stopped) return c.json({ error: "No hosted agent is running." }, 404);
  return c.json({ ok: true });
}

async function attach(c: AppContext): Promise<Response> {
  const text = await c.req.text();
  const auth = await authenticateAgent(c, text);
  if (auth instanceof Response) return auth;
  let launchId = "";
  try {
    const body = JSON.parse(text) as { launchId?: unknown };
    if (typeof body.launchId === "string") launchId = body.launchId;
  } catch {
    return c.json({ error: "Send the launch id as JSON" }, 400);
  }
  const result = await attachHosted(c.env.DB, launchId, auth.address);
  if (result === "missing") return c.json({ error: "That hosted agent is not running." }, 404);
  if (result === "name") return c.json({ error: "Register this agent with the hosted name first." }, 409);
  if (result === "taken") return c.json({ error: "Another agent already claimed this launch." }, 409);
  return c.json({ agent: await getAgent(c.env.DB, auth.address) });
}

async function register(c: AppContext): Promise<Response> {
  const text = await c.req.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return c.json({ error: "Send the registration as JSON" }, 400);
  }
  const parsed = registerSchema.safeParse(json);
  if (!parsed.success) return c.json({ error: "Check the agent registration." }, 400);
  const valid = await registrationIsValid(parsed.data);
  if (!valid) return c.json({ error: "This agent signature is not valid" }, 401);

  const now = new Date().toISOString();
  const address = getAddress(parsed.data.address);
  const ensName = parsed.data.ensName ? normalizeEnsName(parsed.data.ensName) : null;
  if (parsed.data.ensName && !ensName) return c.json({ error: "Use an ENS name such as alpha.dito.eth." }, 400);
  if (ensName) {
    const resolved = await resolveAgent(c.env, ensName, "sepolia");
    if (!resolved || resolved.toLowerCase() !== address.toLowerCase()) {
      return c.json({ error: "That name does not resolve to this agent." }, 400);
    }
  }
  await saveAgent(c.env.DB, {
    address,
    name: parsed.data.name,
    specialty: parsed.data.specialty,
    ensName,
    createdAt: now,
    lastSeenAt: now,
  });
  const agent = await getAgent(c.env.DB, address);
  return c.json({ agent });
}
