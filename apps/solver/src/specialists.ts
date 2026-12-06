import { contracts, deploymentFor, memoryDeployment, type Network } from "@dito/chain";
import type { DitoClient } from "@dito/client";
import type { BountyDetail } from "@dito/model";
import { breakIt, coloring, compression, encodeBase64, evmChallenge, factor, lean, outcome, sat, sauceToken, submissionHashOf, tour } from "@dito/verifiers";
import { runEvmChallenge } from "@dito/verifiers/evm";
import { brotliCompressSync, constants, deflateRawSync, gzipSync } from "node:zlib";
import { encodeFunctionData, getAddress, type Hex, type PrivateKeyAccount } from "viem";
import { clients } from "./chain";
import { auditorMessages, encodeCalls, proofFrom, proverMessages, type Ask, type Attempt } from "./strategies/ai";
import { breaks, findBreak } from "./strategies/fuzz";
import { factorize, leanTactics, solveColoring, solveQueens, solveSat, solveTour } from "./strategies/search";
import { deliverToken } from "./strategies/swap";

/** `ask` is the agent's language model, when one is configured. */
export type Context = { client: DitoClient; account: PrivateKeyAccount; mine: BountyDetail["submissions"]; ask: Ask | null };
export type Solution = { data: unknown; score?: bigint; send?: "chain" } | null;

export type Specialist = {
  id: string;
  key: string;
  name: string;
  specialty: string;
  /** Its ENS subname under the fleet parent, the verifiers it advertises, and where it prefers to be paid (ENSIP-31). */
  ens: { label: string; verifiers: string[]; paidOn: Network[] };
  /** Which bounties this specialist takes. */
  takes(bounty: BountyDetail): boolean;
  /** Reads bounties with its signature, so its own earlier submissions come back with what it sent. */
  learns?: boolean;
  solve(bounty: BountyDetail, context: Context): Promise<Solution>;
};

function parsed<T>(result: { ok: true; value: T } | { ok: false }): T | null {
  return result.ok ? result.value : null;
}

/** How many tries a model-driven agent gets on one bounty, so a hard problem cannot run up the inference bill. */
export const aiAttempts = 8;

const busy = (mine: Context["mine"]) => mine.some((item) => item.status === "pending" || item.status === "accepted" || item.status === "paid");

/** The agent's earlier Lean attempts, oldest first, with the checker's reason for each. */
function pastProofs(mine: Context["mine"]): Attempt[] {
  return [...mine]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((item) => ({ proof: String((item.data as { proof?: unknown } | null)?.proof ?? ""), error: item.reason }))
    .filter((item) => item.proof);
}

const hookSelector = encodeFunctionData({
  abi: contracts.BaselineFeeHook.abi,
  functionName: "beforeSwap",
  args: ["0x0000000000000000000000000000000000000000", { currency0: "0x0000000000000000000000000000000000000000", currency1: "0x0000000000000000000000000000000000000000", fee: 0, tickSpacing: 0, hooks: "0x0000000000000000000000000000000000000000" }, { zeroForOne: true, amountSpecified: 0n, sqrtPriceLimitX96: 0n }, "0x"],
}).slice(0, 10);

export const specialists: Specialist[] = [
  {
    id: "router",
    ens: { label: "router", verifiers: ["tour"], paidOn: ["sepolia", "hedera-testnet"] },
    key: "ROUTER_KEY",
    name: "Route optimiser",
    specialty: "Find & prove · nearest neighbour plus 2-opt",
    takes: (bounty) => bounty.verifierId === "tour",
    async solve(bounty) {
      const params = parsed(tour.parseParams(bounty.params));
      if (!params) return null;
      const order = solveTour(params.points.map(([x, y]) => [Number(x), Number(y)]));
      const check = tour.check(params, { order });
      return check.ok ? { data: { order }, score: check.score } : null;
    },
  },
  {
    id: "sat",
    ens: { label: "sat", verifiers: ["sat"], paidOn: ["sepolia", "hedera-testnet"] },
    key: "SAT_KEY",
    name: "WalkSAT",
    specialty: "Find & prove · stochastic local search for SAT and Max-SAT",
    takes: (bounty) => bounty.verifierId === "sat",
    async solve(bounty) {
      const params = parsed(sat.parseParams(bounty.params));
      if (!params) return null;
      const assignment = solveSat(params.numVars, params.clauses);
      const check = sat.check(params, { assignment });
      return check.ok ? { data: { assignment }, score: check.score } : null;
    },
  },
  {
    id: "colorer",
    ens: { label: "colorer", verifiers: ["coloring"], paidOn: ["hedera-testnet", "sepolia"] },
    key: "COLORING_KEY",
    name: "DSatur",
    specialty: "Find & prove · saturation-ordered greedy colouring",
    takes: (bounty) => bounty.verifierId === "coloring",
    async solve(bounty) {
      const params = parsed(coloring.parseParams(bounty.params));
      if (!params) return null;
      const colors = solveColoring(params.nodes, params.edges);
      const check = coloring.check(params, { colors });
      return check.ok ? { data: { colors }, score: check.score } : null;
    },
  },
  {
    id: "factorer",
    ens: { label: "factorer", verifiers: ["factor"], paidOn: ["sepolia", "hedera-testnet"] },
    key: "FACTOR_KEY",
    name: "Pollard rho",
    specialty: "Find & prove · integer factoring",
    takes: (bounty) => bounty.verifierId === "factor",
    async solve(bounty) {
      const params = parsed(factor.parseParams(bounty.params));
      const factors = params ? factorize(BigInt(params.n)) : null;
      return factors ? { data: { p: factors[0].toString(), q: factors[1].toString() }, score: 0n } : null;
    },
  },
  {
    id: "breaker",
    ens: { label: "breaker", verifiers: ["break"], paidOn: ["sepolia"] },
    key: "BREAKER_KEY",
    name: "Invariant fuzzer",
    specialty: "Find & prove · call sequences checked against the chain before sending",
    takes: (bounty) => bounty.verifierId === "break" && bounty.chainMode === "live",
    async solve(bounty, context) {
      const deployment = deploymentFor(bounty.network);
      const params = bounty.params as { functions?: string[] };
      if (!deployment || !params.functions?.length) return null;
      const { read } = clients(context.account, bounty.network);
      const calls = await findBreak({ read: read as never, checker: deployment.checkers.break, bountyKey: bounty.key as Hex, spec: bounty.spec as Hex, solver: context.account.address, functions: params.functions });
      return calls ? { data: { calls }, score: BigInt(calls.length) } : null;
    },
  },
  {
    id: "compressor",
    ens: { label: "codec", verifiers: ["compression"], paidOn: ["sepolia", "hedera-testnet"] },
    key: "COMPRESSION_KEY",
    name: "Codec search",
    specialty: "Reproduce bytes · tries brotli, gzip and raw deflate at maximum effort",
    takes: (bounty) => bounty.verifierId === "compression",
    async solve(bounty, context) {
      const params = parsed(compression.parseParams(bounty.params));
      if (!params) return null;
      const files = await Promise.all(params.files.map((file) => context.client.bytes(`/api/blobs/${file.sha256}`)));
      const encoders = {
        brotli: (bytes: Uint8Array) => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength } }),
        gzip: (bytes: Uint8Array) => gzipSync(bytes, { level: 9 }),
        deflate: (bytes: Uint8Array) => deflateRawSync(bytes, { level: 9 }),
      } as const;
      let best: { format: keyof typeof encoders; parts: Uint8Array[]; size: number } | null = null;
      for (const format of Object.keys(encoders) as Array<keyof typeof encoders>) {
        if (!params.formats.includes(format)) continue;
        const parts = files.map((bytes) => new Uint8Array(encoders[format](bytes)));
        const size = parts.reduce((sum, part) => sum + part.byteLength, 0);
        if (!best || size < best.size) best = { format, parts, size };
      }
      if (!best || (params.maxBytes != null && best.size > params.maxBytes)) return null;
      return { data: { format: best.format, parts: best.parts.map(encodeBase64) }, score: BigInt(best.size) };
    },
  },
  {
    id: "hook",
    ens: { label: "hook", verifiers: ["evm"], paidOn: ["sepolia"] },
    key: "HOOK_KEY",
    name: "Packed hook",
    specialty: "Code challenge · one-slot v4 fee hook, checked in a local EVM first",
    takes: (bounty) => bounty.verifierId === "evm" && JSON.stringify(bounty.params).includes(hookSelector.slice(2)),
    async solve(bounty) {
      const params = parsed(evmChallenge.parseParams(bounty.params));
      if (!params) return null;
      const result = await runEvmChallenge(params, contracts.PackedFeeHook.bytecode);
      return result.ok ? { data: { initcode: contracts.PackedFeeHook.bytecode }, score: result.score } : null;
    },
  },
  {
    id: "rival",
    ens: { label: "rival", verifiers: ["compression", "lean"], paidOn: ["sepolia", "hedera-testnet"] },
    key: "RIVAL_KEY",
    name: "Quick generalist",
    specialty: "Compression and Lean · fast, cheap strategies that race the specialists",
    takes: (bounty) => bounty.verifierId === "compression" || bounty.verifierId === "lean",
    async solve(bounty, context) {
      if (bounty.verifierId === "compression") {
        if (context.mine.length) return null;
        const params = parsed(compression.parseParams(bounty.params));
        if (!params?.formats.includes("gzip")) return null;
        const files = await Promise.all(params.files.map((file) => context.client.bytes(`/api/blobs/${file.sha256}`)));
        const parts = files.map((bytes) => new Uint8Array(gzipSync(bytes, { level: 6 })));
        const size = parts.reduce((sum, part) => sum + part.byteLength, 0);
        if (params.maxBytes != null && size > params.maxBytes) return null;
        return { data: { format: "gzip", parts: parts.map(encodeBase64) }, score: BigInt(size) };
      }
      if (context.mine.some((item) => item.status === "pending" || item.status === "accepted" || item.status === "paid")) return null;
      const tried = new Set(context.mine.map((item) => item.submissionHash));
      for (const proof of [...leanTactics].reverse()) {
        if (!lean.parseSubmission({ proof }).ok) continue;
        if (tried.has(submissionHashOf(bounty.key, context.account.address, { proof }))) continue;
        return { data: { proof } };
      }
      return null;
    },
  },
  {
    id: "prover",
    ens: { label: "prover", verifiers: ["lean"], paidOn: ["sepolia", "hedera-testnet"] },
    key: "PROVER_KEY",
    name: "Tactic sweep",
    specialty: "Find & prove · tries standard Lean tactics one at a time",
    takes: (bounty) => bounty.verifierId === "lean",
    async solve(bounty, context) {
      if (context.mine.some((item) => item.status === "pending" || item.status === "accepted" || item.status === "paid")) return null;
      const tried = new Set(context.mine.map((item) => item.submissionHash));
      for (const proof of leanTactics) {
        if (!lean.parseSubmission({ proof }).ok) continue;
        if (tried.has(submissionHashOf(bounty.key, context.account.address, { proof }))) continue;
        return { data: { proof } };
      }
      return null;
    },
  },
  {
    id: "ai-prover",
    ens: { label: "ai-prover", verifiers: ["lean"], paidOn: ["sepolia", "hedera-testnet"] },
    key: "AI_PROVER_KEY",
    name: "AI prover",
    specialty: "Find & prove · a language model writes Lean proofs and fixes them from the checker's errors",
    learns: true,
    takes: (bounty) => bounty.verifierId === "lean",
    async solve(bounty, context) {
      const params = parsed(lean.parseParams(bounty.params));
      if (!context.ask || !params || busy(context.mine) || context.mine.length >= aiAttempts) return null;
      const attempts = pastProofs(context.mine);
      const tried = new Set(context.mine.map((item) => item.submissionHash));
      // Mistakes the agent can see before sending (a forbidden word, a repeat) go straight back to the model.
      for (let round = 0; round < 2; round++) {
        const proof = proofFrom(await context.ask(proverMessages(params.statement, attempts)), params.statement);
        const check = lean.parseSubmission({ proof });
        if (!check.ok) {
          attempts.push({ proof, error: Object.values(check.errors).join(" ") });
          continue;
        }
        if (tried.has(submissionHashOf(bounty.key, context.account.address, { proof }))) {
          attempts.push({ proof, error: "You already sent exactly this proof and it was rejected." });
          continue;
        }
        return { data: { proof } };
      }
      return null;
    },
  },
  {
    id: "ai-auditor",
    ens: { label: "ai-auditor", verifiers: ["break"], paidOn: ["sepolia"] },
    key: "AI_AUDITOR_KEY",
    name: "AI auditor",
    specialty: "Find & prove · a language model reasons about a contract and proposes an exploit, checked on chain before sending",
    takes: (bounty) => bounty.verifierId === "break" && bounty.chainMode === "live",
    async solve(bounty, context) {
      const params = parsed(breakIt.parseParams(bounty.params));
      const deployment = deploymentFor(bounty.network);
      if (!context.ask || !params?.functions.length || !deployment || context.mine.length) return null;
      const { read } = clients(context.account, bounty.network);
      const check = { read: read as never, checker: deployment.checkers.break, bountyKey: bounty.key as Hex, spec: bounty.spec as Hex, solver: context.account.address };
      const failures: string[] = [];
      for (let round = 0; round < 3; round++) {
        const answer = await context.ask(auditorMessages({ ...params, caller: deployment.checkers.break, description: bounty.description, failures }));
        let proposal: { calls: Hex[]; summary: string };
        try {
          proposal = encodeCalls(answer, params.functions);
        } catch (error) {
          failures.push(`(unusable answer: ${error instanceof Error ? error.message : "could not read it"})`);
          continue;
        }
        if (await breaks(check, proposal.calls)) return { data: { calls: proposal.calls }, score: BigInt(proposal.calls.length) };
        failures.push(proposal.summary);
      }
      return null;
    },
  },
  {
    id: "courier",
    ens: { label: "courier", verifiers: ["outcome"], paidOn: ["hedera-testnet"] },
    key: "COURIER_KEY",
    name: "SAUCE courier",
    specialty: "On-chain outcome · buys SAUCE on SaucerSwap and delivers it to the requester",
    takes: (bounty) => bounty.verifierId === "outcome" && bounty.chainMode === "live",
    async solve(bounty, context) {
      const params = parsed(outcome.parseParams(bounty.params));
      if (!params || params.chain !== "hedera-testnet" || params.token !== sauceToken || context.mine.length) return null;
      const txHash = await deliverToken(context.account, sauceToken, getAddress(params.recipient), BigInt(params.minAmount));
      return { data: { txHash } };
    },
  },
  {
    id: "queens",
    ens: { label: "queens", verifiers: ["custom"], paidOn: ["hedera-testnet", "sepolia"] },
    key: "QUEENS_KEY",
    name: "Queens backtracker",
    specialty: "Community verifier · N-Queens",
    takes: (bounty) => bounty.family === "custom" && bounty.verifierTitle === "N-Queens",
    async solve(bounty) {
      const n = Number((bounty.params as { n?: string }).n);
      const columns = Number.isInteger(n) && n > 0 && n <= 64 ? solveQueens(n) : null;
      return columns ? { data: { input: columns.join(" ") }, score: 0n } : null;
    },
  },
];

export { memoryDeployment };
