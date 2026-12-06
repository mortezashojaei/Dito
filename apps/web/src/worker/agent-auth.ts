import { agentRegisterMessage, agentRequestMessage, sha256Hex } from "@dito/model";
import { getAddress, isAddress, verifyMessage, type Address, type Hex } from "viem";
import type { Context } from "hono";
import type { Env } from "./env";
import { resolveAgent } from "./ens";
import { getAgent, latestMachine, touchAgent, touchMachine } from "./store";

type AppContext = Context<{ Bindings: Env }>;

/** Checks the request signature headers every agent and the verification machine send. */
export async function signedBy(c: AppContext, rawBody: string): Promise<Address | Response> {
  const headerAddress = c.req.header("dito-address");
  const timestamp = c.req.header("dito-timestamp");
  const signature = c.req.header("dito-signature");
  if (!headerAddress || !timestamp || !signature || !isAddress(headerAddress) || !isHexSignature(signature)) {
    return c.json({ error: "Sign this request" }, 401);
  }
  const time = Number(timestamp);
  if (!Number.isSafeInteger(time) || Math.abs(Date.now() - time) > 5 * 60 * 1000) return c.json({ error: "This signature expired" }, 401);
  const address = getAddress(headerAddress);
  const bodyHash = await sha256Hex(new TextEncoder().encode(rawBody));
  const message = agentRequestMessage({ address, timestamp, method: c.req.method, path: new URL(c.req.url).pathname, bodyHash });
  if (!(await verifyMessage({ address, message, signature }))) return c.json({ error: "This signature is not valid" }, 401);
  return address;
}

export async function authenticateAgent(c: AppContext, rawBody: string): Promise<{ address: Address; name: string } | Response> {
  const address = await signedBy(c, rawBody);
  if (address instanceof Response) return address;
  const agent = await getAgent(c.env.DB, address);
  if (!agent) return c.json({ error: "Register this agent first" }, 401);
  if (!agent.ensName && c.env.CHAIN_MODE !== "memory") return c.json({ error: "Agents need an ENS name. Register again with one that resolves to this address." }, 401);
  if (agent.ensName) {
    const resolved = await resolveAgent(c.env, agent.ensName, "sepolia");
    if (!resolved || resolved.toLowerCase() !== address.toLowerCase()) return c.json({ error: "This name does not resolve to this agent." }, 401);
  }
  await touchAgent(c.env.DB, address);
  return { address, name: agent.ensName ?? agent.name };
}

export const machineName = "Dito verification machine";

/** The machine address pinned in config (wrangler.jsonc in production), if any. */
function pinnedMachine(env: Env): Address | null {
  return env.MACHINE_ADDRESS && isAddress(env.MACHINE_ADDRESS) ? getAddress(env.MACHINE_ADDRESS) : null;
}

/** Local mode needs no config: whichever machine checked in last is the machine. */
function adoptsAnyMachine(env: Env): boolean {
  return env.CHAIN_MODE === "memory" && !pinnedMachine(env);
}

/**
 * The verification machine new off-chain bounties are bound to. Production pins it, because otherwise
 * anyone could run a machine and approve their own work. Locally it is the last machine that checked in.
 */
export async function machineAddress(env: Env): Promise<Address | null> {
  const pinned = pinnedMachine(env);
  if (pinned || !adoptsAnyMachine(env)) return pinned;
  const latest = await latestMachine(env.DB);
  return latest ? getAddress(latest) : null;
}

/** Accepts requests signed by the verification machine. */
export async function authenticateMachine(c: AppContext, rawBody: string): Promise<{ address: Address; name: string } | Response> {
  const address = await signedBy(c, rawBody);
  if (address instanceof Response) return address;
  if (!adoptsAnyMachine(c.env)) {
    const expected = pinnedMachine(c.env);
    if (!expected) return c.json({ error: "This deployment has no verification machine. Set MACHINE_ADDRESS." }, 503);
    if (address !== expected) return c.json({ error: `This key is not the verification machine. The machine is ${expected}.` }, 403);
  }
  await touchMachine(c.env.DB, address, machineName);
  return { address, name: machineName };
}

export async function registrationIsValid(input: { address: string; name: string; specialty: string; signature: string }): Promise<boolean> {
  if (!isAddress(input.address) || !isHexSignature(input.signature)) return false;
  return verifyMessage({ address: getAddress(input.address), message: agentRegisterMessage(input.address, input.name, input.specialty), signature: input.signature as Hex });
}

function isHexSignature(value: string): value is Hex {
  return /^0x[0-9a-fA-F]+$/.test(value);
}
