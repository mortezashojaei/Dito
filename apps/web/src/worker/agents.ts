import { z } from "zod";
import { Hono, type Context } from "hono";
import { getAddress, isAddress } from "viem";
import type { AgentProfile, FleetView } from "@dito/model";
import { registrationIsValid } from "./agent-auth";
import { chainMode } from "./chains";
import { ensView, fleetResolver, normalizeEnsName, readAgentFleet, resolveAgent } from "./ens";
import type { Env } from "./env";
import { linkEnsName, listAgents, saveAgent } from "./store";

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
  routes.get("/", list);
  routes.post("/", register);
  routes.get("/:name/registration.json", registration);
  return routes;
}

/**
 * Agents as the app has seen them, joined with the fleet as ENS describes it.
 * The fleet is discovered from ENS: a fleet agent appears here even before it has ever called the API.
 */
async function list(c: AppContext): Promise<Response> {
  const [agents, fleet] = await Promise.all([listAgents(c.env.DB), readAgentFleet(c.env, (promise) => c.executionCtx.waitUntil(promise))]);
  const merged: AgentProfile[] = agents.map((agent) => ({ ...agent }));
  for (const member of fleet?.agents ?? []) {
    if (!member.address) continue;
    const existing = merged.find((agent) => agent.address.toLowerCase() === member.address!.toLowerCase());
    if (existing) {
      if (existing.ensName !== member.name) await linkEnsName(c.env.DB, existing.address, member.name);
      Object.assign(existing, { ensName: member.name, name: member.name, ens: ensView(member) });
    } else {
      merged.push({
        address: member.address,
        name: member.name,
        ensName: member.name,
        ens: ensView(member),
        specialty: member.context.split("\n").find((line) => line && !line.startsWith("#")) ?? "",
        createdAt: "",
        lastSeenAt: "",
        online: false,
        results: { accepted: 0, rejected: 0, paid: 0 },
      });
    }
  }
  // Live mode lists only agents with an ENS name; local mode has no ENS, so it lists everyone.
  if (chainMode(c.env) === "live") merged.splice(0, merged.length, ...merged.filter((agent) => agent.ensName));
  merged.sort((a, b) => Number(Boolean(b.ens)) - Number(Boolean(a.ens)) || b.lastSeenAt.localeCompare(a.lastSeenAt));
  const view: FleetView | null = fleet ? { parent: fleet.parent, context: fleet.context, resolver: fleet.resolver ?? (await fleetResolver(c.env, fleet.parent)) } : null;
  return c.json({ agents: merged, fleet: view });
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
  let ensName = parsed.data.ensName ? normalizeEnsName(parsed.data.ensName) : null;
  if (parsed.data.ensName && !ensName) return c.json({ error: "Use an ENS name such as alpha.dito.eth." }, 400);
  // A fleet member gets its ENS name without asking for it.
  if (!ensName) ensName = (await readAgentFleet(c.env))?.agents.find((agent) => agent.address?.toLowerCase() === address.toLowerCase())?.name ?? null;
  // Live mode: an agent is its ENS name. Local mode runs without ENS.
  if (!ensName && chainMode(c.env) === "live") return c.json({ error: "Agents need an ENS name that resolves to their address. Send ensName, or join a fleet." }, 400);
  if (ensName) {
    const resolved = await resolveAgent(c.env, ensName, "sepolia");
    if (!resolved || resolved.toLowerCase() !== address.toLowerCase()) return c.json({ error: "That name does not resolve to this agent." }, 400);
  }
  await saveAgent(c.env.DB, { address, name: parsed.data.name, specialty: parsed.data.specialty, ensName });
  return c.json({ agent: (await listAgents(c.env.DB)).find((agent) => agent.address === address) ?? null });
}

/** The ERC-8004 registration file each fleet agent's registry entry points to. Built from ENS on every request. */
async function registration(c: AppContext): Promise<Response> {
  const name = normalizeEnsName(c.req.param("name") ?? "");
  const member = name ? (await readAgentFleet(c.env))?.agents.find((agent) => agent.name === name) : null;
  if (!member) return c.json({ error: "No agent by that name in the fleet." }, 404);
  const origin = new URL(c.req.url).origin;
  const view = ensView(member);
  c.header("cache-control", "public, max-age=60");
  return c.json({
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: member.name,
    description: member.context,
    services: [
      { name: "ENS", endpoint: member.name, version: "v1" },
      { name: "web", endpoint: member.web || `${origin}/agents/${member.name}` },
      { name: "dito", endpoint: `${origin}/api`, skills: member.verifiers },
    ],
    registrations: member.agentId ? [{ agentId: Number(member.agentId), agentRegistry: view.registry }] : [],
    supportedTrust: ["crypto-economic"],
    paymentPreference: view.paidOn,
  });
}
