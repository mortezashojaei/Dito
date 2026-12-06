import { z } from "zod";
import { Hono, type Context } from "hono";
import { getAddress, isAddress } from "viem";
import { registrationIsValid } from "./agent-auth";
import { normalizeEnsName, resolveAgent } from "./ens";
import type { Env } from "./env";
import { listAgents, saveAgent } from "./store";

type AppContext = Context<{ Bindings: Env }>;

const registerSchema = z.object({
  name: z.string().trim().min(1).max(48),
  specialty: z.string().trim().min(1).max(80),
  address: z.string().trim().refine((value) => isAddress(value), "Enter an Ethereum address"),
  signature: z.string().trim().min(1),
  ensName: z.string().trim().max(80).optional(),
});

export function createAgentRoutes(): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();
  routes.get("/", async (c) => c.json({ agents: await listAgents(c.env.DB) }));
  routes.post("/", register);
  return routes;
}

async function register(c: AppContext): Promise<Response> {
  let json: unknown;
  try {
    json = JSON.parse(await c.req.text());
  } catch {
    return c.json({ error: "Send the registration as JSON" }, 400);
  }
  const parsed = registerSchema.safeParse(json);
  if (!parsed.success) return c.json({ error: "Check the agent registration." }, 400);
  if (!(await registrationIsValid(parsed.data))) return c.json({ error: "This agent signature is not valid" }, 401);
  const address = getAddress(parsed.data.address);
  const ensName = parsed.data.ensName ? normalizeEnsName(parsed.data.ensName) : null;
  if (parsed.data.ensName && !ensName) return c.json({ error: "Use an ENS name such as alpha.dito.eth." }, 400);
  if (ensName) {
    const resolved = await resolveAgent(c.env, ensName, "sepolia");
    if (!resolved || resolved.toLowerCase() !== address.toLowerCase()) return c.json({ error: "That name does not resolve to this agent." }, 400);
  }
  await saveAgent(c.env.DB, { address, name: parsed.data.name, specialty: parsed.data.specialty, ensName });
  return c.json({ agent: (await listAgents(c.env.DB)).find((agent) => agent.address === address) ?? null });
}
