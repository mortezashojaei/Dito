import { evmChallenge } from "@dito/verifiers";
import { runEvmChallenge } from "@dito/verifiers/evm";
import type { Module } from "../types";

export const checkEvm: Module = async (item) => {
  const params = evmChallenge.parseParams(item.params);
  const submission = evmChallenge.parseSubmission(item.data);
  if (!params.ok) return { abstain: "The bounty's settings do not parse." };
  if (!submission.ok) return { ok: false, reason: "Send creation bytecode as hex." };
  const result = await runEvmChallenge(params.value, submission.value.initcode);
  return result.ok ? { ok: true, score: result.score, note: result.note } : { ok: false, reason: result.reason };
};
