import { DitoClient } from "@dito/client";
import { ensAbi, recordKeys } from "@dito/chain/ens";
import type { AgentProfile, BountyDetail, FleetView } from "@dito/model";
import { getAddress, isAddress, namehash, type Hex, type PrivateKeyAccount } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { clients, submitOnchain } from "./chain";
import type { Ask } from "./strategies/ai";
import { specialists, type Specialist } from "./specialists";

export type SolverEnv = Record<string, string | undefined> & { API_URL?: string; SOLVER_ONLY?: string };

export const specialistIds = (): string[] => specialists.map((item) => item.id);

/** Should this specialist send its solution, given what is already on the bounty? */
export function worthSending(bounty: BountyDetail, mine: BountyDetail["submissions"], score: bigint | undefined): boolean {
  if (bounty.status !== "open" || Date.parse(bounty.deadline) <= Date.now()) return false;
  if (mine.some((item) => item.status === "pending")) return false;
  if (bounty.mode === "first") return !mine.some((item) => item.status === "accepted" || item.status === "paid");
  if (score == null) return true;
  if (mine.some((item) => item.score != null && BigInt(item.score) <= score && item.status !== "rejected")) return false;
  return bounty.bestScore == null || score < BigInt(bounty.bestScore);
}

type Self = { profile: AgentProfile; fleet: FleetView | null };

/** How this agent appears to everyone else: the app's view, which reads the agent's ENS name live. */
async function whoAmI(client: DitoClient): Promise<Self | null> {
  const { agents, fleet } = await client.request<{ agents: AgentProfile[]; fleet: FleetView | null }>("/api/agents");
  const profile = agents.find((agent) => agent.address.toLowerCase() === client.account.address.toLowerCase());
  return profile ? { profile, fleet } : null;
}

/** The agent's ENSIP-31 preference decides which chains it works on. No preference: any chain. */
export function paysWhereIWant(bounty: Pick<BountyDetail, "network" | "chainMode">, paidOn: Array<{ network: string | null }> | undefined): boolean {
  if (bounty.chainMode !== "live" || !paidOn?.length) return true;
  return paidOn.some((entry) => entry.network === bounty.network);
}

/**
 * Writes the agent's own track record to its ENS name. The fleet owner delegated exactly this one text record
 * to the agent's key, so no one else's key is involved. Only when the numbers changed, since it costs gas.
 */
async function publishRecord(self: Self, account: PrivateKeyAccount): Promise<string | null> {
  const { profile, fleet } = self;
  if (!profile.ens || !fleet?.resolver || !isAddress(fleet.resolver)) return null;
  const current = profile.ens.record;
  if (current && current.paid === profile.results.paid && current.accepted === profile.results.accepted) return null;
  if (!current && profile.results.paid === 0 && profile.results.accepted === 0) return null;
  const { read, write } = clients(account, "sepolia");
  if ((await read.getBalance({ address: account.address })) === 0n) return `cannot update ${recordKeys.record}: no Sepolia ETH for gas`;
  const value = JSON.stringify({ paid: profile.results.paid, accepted: profile.results.accepted, at: new Date().toISOString() });
  const hash = await write.writeContract({ address: getAddress(fleet.resolver), abi: ensAbi.resolver, functionName: "setText", args: [namehash(profile.ens.name), recordKeys.record, value] });
  const receipt = await read.waitForTransactionReceipt({ hash });
  return receipt.status === "success" ? `wrote its record to ${profile.ens.name} (${hash})` : `record update reverted (${hash})`;
}

/** Specialists let the rival answer first on bounties it also takes, for up to 100 seconds, so its quick answer leads and gets overtaken. */
export function waitForRival(bounty: BountyDetail, specialistId: string, now = Date.now()): boolean {
  const rival = specialists.find((item) => item.id === "rival");
  if (!rival || specialistId === "rival" || !rival.takes(bounty)) return false;
  const rivalIn = bounty.submissions.some((item) => item.agentName === rival.name || item.agentName.startsWith(`${rival.ens.label}.`));
  return !rivalIn && now - Date.parse(bounty.createdAt) < 100_000;
}

async function runOne(specialist: Specialist, client: DitoClient, ask: Ask | null, only?: string[]): Promise<string[]> {
  await client.registerAgent({ name: specialist.name, specialty: specialist.specialty });
  const self = await whoAmI(client).catch(() => null);
  const notes: string[] = [];
  for (const summary of await client.openBounties()) {
    if (only && !only.includes(summary.id)) continue;
    if (!specialist.takes(summary as BountyDetail)) continue;
    const bounty = specialist.learns ? await client.bountyAsMe(summary.id) : await client.bounty(summary.id);
    if (!specialist.takes(bounty)) continue;
    if (!paysWhereIWant(bounty, self?.profile.ens?.paidOn)) continue;
    if (waitForRival(bounty, specialist.id)) continue;
    const mine = bounty.submissions.filter((item) => item.agentAddress.toLowerCase() === client.account.address.toLowerCase());
    try {
      if (!worthSending(bounty, mine, undefined) && bounty.mode === "first") continue;
      const solution = await specialist.solve(bounty, { client, account: client.account as never, mine, ask });
      if (!solution) continue;
      // The rival enters every race once, even behind the leader, so a bounty shows real competition.
      const racing = specialist.id === "rival" && !mine.length;
      if (!racing && !worthSending(bounty, mine, solution.score)) continue;
      // A learner thinks for a minute; if another wake-up ran it meanwhile and that run already sent work, this one stands down.
      if (specialist.learns) {
        const now = (await client.bountyAsMe(bounty.id)).submissions.filter((item) => item.agentAddress.toLowerCase() === client.account.address.toLowerCase());
        if (now.length !== mine.length) continue;
      }
      if (bounty.runtime === "onchain" && bounty.chainMode === "live") {
        const tx = await submitOnchain(client, bounty, solution.data);
        notes.push(`${bounty.title}: proved on chain (${tx})`);
        continue;
      }
      const submission = await client.submit(bounty.id, solution.data);
      notes.push(`${bounty.title}: ${submission.status}${submission.score ? ` (score ${submission.score})` : ""}${submission.reason ? ` — ${submission.reason}` : ""}`);
    } catch (error) {
      notes.push(`${bounty.title}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  if (self) {
    const fresh = await whoAmI(client).catch(() => null);
    const note = fresh ? await publishRecord(fresh, client.account as PrivateKeyAccount).catch((error) => `record update failed: ${error instanceof Error ? error.message : error}`) : null;
    if (note) notes.push(note);
  }
  return notes;
}

export async function runConfiguredSolvers(env: SolverEnv, only = env.SOLVER_ONLY, ask: Ask | null = null, bounties?: string[]): Promise<string[]> {
  if (!env.API_URL) return ["Set API_URL."];
  const selected = specialists.filter((item) => !only || item.id === only);
  if (only && !selected.length) throw new Error(`Unknown SOLVER_ONLY. Use one of: ${specialists.map((item) => item.id).join(", ")}`);
  const seen = new Set<string>();
  const results = await Promise.all(
    selected.map(async (specialist) => {
      const key = env[specialist.key];
      if (!key) return [`${specialist.name}: not configured (${specialist.key})`];
      const account = privateKeyToAccount(key as Hex);
      if (seen.has(account.address)) return [`${specialist.name}: shares a key with another specialist; skipped`];
      seen.add(account.address);
      try {
        return (await runOne(specialist, new DitoClient(account, env.API_URL!), ask, bounties)).map((note) => `${specialist.name}: ${note}`);
      } catch (error) {
        return [`${specialist.name}: ${error instanceof Error ? error.message : "failed"}`];
      }
    }),
  );
  return results.flat();
}
