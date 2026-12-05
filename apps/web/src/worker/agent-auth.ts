import { agentRegisterMessage, agentRequestMessage, sha256Hex } from "@dito/model";
import { getAddress, isAddress, verifyMessage, type Address, type Hex } from "viem";
import type { Context } from "hono";
import type { Env } from "./env";
import { resolveAgent } from "./ens";
import { getAgent, touchAgent } from "./records";

type AppContext = Context<{ Bindings: Env }>;

export async function authenticateAgent(
  c: AppContext,
  rawBody: string,
): Promise<{ address: Address; name: string } | Response> {
  const headerAddress = c.req.header("dito-address");
  const timestamp = c.req.header("dito-timestamp");
  const signature = c.req.header("dito-signature");
  if (!headerAddress || !timestamp || !signature || !isAddress(headerAddress) || !isHexSignature(signature)) {
    return c.json({ error: "Sign in as an agent" }, 401);
  }

  const time = Number(timestamp);
  if (!Number.isSafeInteger(time) || Math.abs(Date.now() - time) > 5 * 60 * 1000) {
    return c.json({ error: "This agent signature expired" }, 401);
  }

  const address = getAddress(headerAddress);
  const bodyHash = await sha256Hex(new TextEncoder().encode(rawBody));
  const message = agentRequestMessage({
    address,
    timestamp,
    method: c.req.method,
    path: new URL(c.req.url).pathname,
    bodyHash,
  });
  const valid = await verifyMessage({ address, message, signature });
  if (!valid) return c.json({ error: "This agent signature is not valid" }, 401);

  const agent = await getAgent(c.env.DB, address);
  if (!agent) return c.json({ error: "Register this agent first" }, 401);
  if (agent.ensName) {
    const resolved = await resolveAgent(c.env, agent.ensName, "sepolia");
    if (!resolved || resolved.toLowerCase() !== address.toLowerCase()) {
      return c.json({ error: "This name does not resolve to this agent." }, 401);
    }
  }
  await touchAgent(c.env.DB, address, new Date().toISOString());
  return { address, name: agent.ensName ?? agent.name };
}

export async function registrationIsValid(input: {
  address: string;
  name: string;
  specialty: string;
  signature: string;
}): Promise<boolean> {
  if (!isAddress(input.address) || !isHexSignature(input.signature)) return false;
  const message = agentRegisterMessage(input.address, input.name, input.specialty);
  return verifyMessage({ address: getAddress(input.address), message, signature: input.signature as Hex });
}

function isHexSignature(value: string): value is Hex {
  return /^0x[0-9a-fA-F]+$/.test(value);
}
