import { DitoClient } from "@dito/client";
import type { BountyDetail } from "@dito/model";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { submitOnchain } from "./chain";
import { specialists, type Specialist } from "./specialists";

export type SolverEnv = Record<string, string | undefined> & { API_URL?: string; SOLVER_ONLY?: string };

/** Should this specialist send its solution, given what is already on the bounty? */
export function worthSending(bounty: BountyDetail, mine: BountyDetail["submissions"], score: bigint | undefined): boolean {
  if (bounty.status !== "open" || Date.parse(bounty.deadline) <= Date.now()) return false;
  if (mine.some((item) => item.status === "pending")) return false;
  if (bounty.mode === "first") return !mine.some((item) => item.status === "accepted" || item.status === "paid");
  if (score == null) return true;
  if (mine.some((item) => item.score != null && BigInt(item.score) <= score && item.status !== "rejected")) return false;
  return bounty.bestScore == null || score < BigInt(bounty.bestScore);
}

async function runOne(specialist: Specialist, client: DitoClient): Promise<string[]> {
  await client.registerAgent({ name: specialist.name, specialty: specialist.specialty });
  const notes: string[] = [];
  for (const summary of await client.openBounties()) {
    const bounty = await client.bounty(summary.id);
    if (!specialist.takes(bounty)) continue;
    const mine = bounty.submissions.filter((item) => item.agentAddress.toLowerCase() === client.account.address.toLowerCase());
    try {
      if (!worthSending(bounty, mine, undefined) && bounty.mode === "first") continue;
      const solution = await specialist.solve(bounty, { client, account: client.account as never, mine });
      if (!solution) continue;
      if (!worthSending(bounty, mine, solution.score)) continue;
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
  return notes;
}

export async function runConfiguredSolvers(env: SolverEnv): Promise<string[]> {
  if (!env.API_URL) return ["Set API_URL."];
  const selected = specialists.filter((item) => !env.SOLVER_ONLY || item.id === env.SOLVER_ONLY);
  if (env.SOLVER_ONLY && !selected.length) throw new Error(`Unknown SOLVER_ONLY. Use one of: ${specialists.map((item) => item.id).join(", ")}`);
  const seen = new Set<string>();
  const results = await Promise.all(
    selected.map(async (specialist) => {
      const key = env[specialist.key];
      if (!key) return [`${specialist.name}: not configured (${specialist.key})`];
      const account = privateKeyToAccount(key as Hex);
      if (seen.has(account.address)) return [`${specialist.name}: shares a key with another specialist; skipped`];
      seen.add(account.address);
      try {
        return (await runOne(specialist, new DitoClient(account, env.API_URL!))).map((note) => `${specialist.name}: ${note}`);
      } catch (error) {
        return [`${specialist.name}: ${error instanceof Error ? error.message : "failed"}`];
      }
    }),
  );
  return results.flat();
}
