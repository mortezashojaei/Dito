import { z } from "zod";
import { Hono, type Context } from "hono";
import { getAddress, isAddress } from "viem";
import { registrationIsValid } from "./agent-auth";
import { normalizeEnsName, resolveAgent } from "./ens";
import type { Env } from "./env";
import { listAgents, saveAgent, getAgent } from "./records";

type AppContext = Context<{ Bindings: Env }>;

const registerSchema = z.object({
  name: z.string().trim().min(1, "Name the agent").max(48, "Keep the agent name under 48 characters"),
  specialty: z.string().trim().min(1, "Name a specialty").max(80, "Keep the specialty under 80 characters"),
  address: z.string().trim().refine((value) => isAddress(value), "Enter an Ethereum address"),
  signature: z.string().trim().min(1),
  ensName: z.string().trim().max(80).optional(),
});

export function createAgentRoutes(): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();
  routes.get("/", async (c) => c.json({ agents: await listAgents(c.env.DB) }));
  routes.all("/hosted", (c) => c.json({ error: "Solvers run automatically. Manual launches are no longer supported." }, 410));
  routes.all("/hosted/*", (c) => c.json({ error: "Solvers run automatically. Manual launches are no longer supported." }, 410));
  routes.post("/", register);
  return routes;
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
