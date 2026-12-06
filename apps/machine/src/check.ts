import { decodeAttestorSpec, escrowAbi, networkInfo, signVerdict } from "@dito/chain";
import type { DitoClient } from "@dito/client";
import { moduleHash, paramsHash, submissionHashOf } from "@dito/verifiers";
import { createPublicClient, getAddress, http, keccak256 } from "viem";
import { checkCompression } from "./modules/compression";
import { checkEvm } from "./modules/evm";
import { checkLean } from "./modules/lean";
import { checkOutcome } from "./modules/outcome";
import { checkWasm } from "./modules/wasm";
import type { Judgement, Module, ModuleContext, WorkItem } from "./types";

export const modules: Record<string, Module> = {
  "dito:compression@1": checkCompression,
  "dito:outcome@1": checkOutcome,
  "dito:evm@1": checkEvm,
  "dito:lean4-core@1": checkLean,
};

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([promise, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

/**
 * Decides one submission. The machine trusts nothing the API says that it can check itself:
 * it decodes the spec, recomputes the params, module and submission hashes, and in live mode
 * compares the spec with the hash the escrow holds on chain.
 */
export async function judge(item: WorkItem, context: ModuleContext, self: string, options: { checkChain?: boolean } = {}): Promise<Judgement> {
  const spec = decodeAttestorSpec(item.spec);
  if (!spec.attestors.some((address) => getAddress(address) === getAddress(self))) return { abstain: "This bounty was funded for a different verification key." };
  if (spec.moduleHash !== moduleHash(item.module)) return { abstain: "The module does not match the bounty's spec." };
  if (spec.paramsHash !== paramsHash(item.params)) return { abstain: "The settings do not match the bounty's spec." };
  if (submissionHashOf(item.bountyKey, item.payee, item.data) !== item.submissionHash) return { abstain: "The submission hash does not match its data." };
  if (options.checkChain && item.chainMode === "live" && item.escrow) {
    const client = createPublicClient({ chain: networkInfo[item.network].chain, transport: http(context.rpcUrl(item.network)) });
    const onChain = await client.readContract({ address: item.escrow, abi: escrowAbi, functionName: "bounties", args: [item.bountyKey] });
    if (onChain[8].toLowerCase() !== keccak256(item.spec).toLowerCase()) return { abstain: "The escrow holds a different spec for this bounty." };
  }
  if (Date.parse(item.submittedAt) > Date.parse(item.deadline)) return { ok: false, reason: "Submitted after the deadline." };

  const module = item.module.startsWith("wasm:") ? checkWasm : modules[item.module];
  if (!module) return { abstain: `This machine does not run ${item.module}.` };
  try {
    return await withTimeout(module(item, context), 180_000, { abstain: "The check ran out of time." });
  } catch (error) {
    return { abstain: `The check failed to run: ${error instanceof Error ? error.message : "unknown error"}` };
  }
}

/** Work the machine abstained on, so it is not re-checked every tick. Cleared after ten minutes. */
const abstained = new Map<string, number>();

/** One pass: fetch pending work, check each submission, and send a signed verdict for each. */
export async function checkOnce(client: DitoClient, context: ModuleContext, options: { checkChain?: boolean } = {}): Promise<string[]> {
  const self = client.account.address;
  const { work } = await client.request<{ work: WorkItem[] }>("/api/machine/work", "GET", undefined, true);
  const notes: string[] = [];
  for (const item of work) {
    const skippedAt = abstained.get(item.submissionId);
    if (skippedAt && Date.now() - skippedAt < 600_000) continue;
    const judgement = await judge(item, context, self, options);
    if ("abstain" in judgement) {
      abstained.set(item.submissionId, Date.now());
      notes.push(`${item.submissionId}: abstained (${judgement.abstain})`);
      continue;
    }
    const signature = judgement.ok
      ? await signVerdict(client.account, item.chainId, item.attestorSet, { bountyId: item.bountyKey, submissionHash: item.submissionHash, solver: item.payee, score: judgement.score })
      : null;
    await client.request("/api/machine/verdicts", "POST", {
      submissionId: item.submissionId,
      pass: judgement.ok,
      score: judgement.ok ? judgement.score.toString() : null,
      reason: judgement.ok ? (judgement.note ?? null) : judgement.reason,
      signature,
    });
    notes.push(`${item.submissionId}: ${judgement.ok ? `pass (score ${judgement.score})` : `fail (${judgement.reason})`}`);
  }
  return notes;
}
