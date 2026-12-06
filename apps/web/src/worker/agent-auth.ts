import { agentRegisterMessage, agentRequestMessage, attestorRegisterMessage, sha256Hex } from "@dito/model";
import { getAddress, isAddress, verifyMessage, type Address, type Hex } from "viem";
import type { Context } from "hono";
import type { Env } from "./env";
import { resolveAgent } from "./ens";
import { getAgent, getAttestor, touchAgent, touchAttestor } from "./store";

type AppContext = Context<{ Bindings: Env }>;

/** Checks the request signature headers every agent and attestor sends. */
async function signedBy(c: AppContext, rawBody: string): Promise<Address | Response> {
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
  if (agent.ensName) {
    const resolved = await resolveAgent(c.env, agent.ensName, "sepolia");
    if (!resolved || resolved.toLowerCase() !== address.toLowerCase()) return c.json({ error: "This name does not resolve to this agent." }, 401);
  }
  await touchAgent(c.env.DB, address);
  return { address, name: agent.ensName ?? agent.name };
}

export async function authenticateAttestor(c: AppContext, rawBody: string): Promise<{ address: Address; name: string } | Response> {
  const address = await signedBy(c, rawBody);
  if (address instanceof Response) return address;
  const attestor = await getAttestor(c.env.DB, address);
  if (!attestor) return c.json({ error: "Register this attestor first" }, 401);
  await touchAttestor(c.env.DB, address);
  return { address, name: attestor.name };
}

export async function registrationIsValid(input: { address: string; name: string; specialty: string; signature: string }): Promise<boolean> {
  if (!isAddress(input.address) || !isHexSignature(input.signature)) return false;
  return verifyMessage({ address: getAddress(input.address), message: agentRegisterMessage(input.address, input.name, input.specialty), signature: input.signature as Hex });
}

export async function attestorRegistrationIsValid(input: { address: string; name: string; operator: string; signature: string }): Promise<boolean> {
  if (!isAddress(input.address) || !isHexSignature(input.signature)) return false;
  return verifyMessage({ address: getAddress(input.address), message: attestorRegisterMessage(input.address, input.name, input.operator), signature: input.signature as Hex });
}

function isHexSignature(value: string): value is Hex {
  return /^0x[0-9a-fA-F]+$/.test(value);
}
