import { submissionKey } from "@dito/chain";
import type { BountyDetail, BountyVerifier, Submission } from "@dito/model";
import { compressGzip, encodeBase64, textToBytes, verifyHook } from "@dito/verifier";

export type SolverActions = {
  verifier?: BountyVerifier;
  compress?: (input: Uint8Array) => Promise<Uint8Array>;
  swap?: () => Promise<string>;
  hookSource?: string;
  hookReady?: () => Promise<boolean>;
};

export type SolverApi = {
  address: string;
  listFunded(): Promise<Array<{ id: string }>>;
  getBounty(id: string): Promise<BountyDetail>;
  getFile(id: string): Promise<Uint8Array>;
  register(): Promise<void>;
  startAttempt(id: string): Promise<{ id: string; submissions: Submission[] }>;
  submit(bountyId: string, attemptId: string, artifactBase64: string): Promise<Submission>;
};

export async function pollOnce(
  api: SolverApi,
  limits?: { maxSubmissions?: number },
  actions?: SolverActions,
): Promise<string[]> {
  await api.register();
  const open = await api.listFunded();
  const notes: string[] = [];
  for (const item of open) {
    const bounty = await api.getBounty(item.id);
    if (bounty.status !== "funded" || !bounty.task) continue;
    if (Date.parse(bounty.deadline) <= Date.now()) continue;

    if (actions?.verifier && bounty.verifier !== actions.verifier) continue;
    try {
      const note = await solveOne(api, bounty, limits?.maxSubmissions, actions);
      if (note) notes.push(note);
    } catch (error) {
      notes.push(`${bounty.id}: ${error instanceof Error ? error.message : "Solver failed"}`);
    }
  }
  return notes;
}

async function solveOne(
  api: SolverApi,
  bounty: BountyDetail,
  maxSubmissions?: number,
  actions?: SolverActions,
): Promise<string | null> {
  if (bounty.verifier === "swap") return solveSwap(api, bounty, actions?.swap);
  if (bounty.verifier === "hook") return solveHook(api, bounty, actions);
  const target = bounty.task?.targetBytes;
  if (target == null) return null;

  let attempt = bounty.attempts.find((item) => item.agentAddress.toLowerCase() === api.address.toLowerCase());
  if (!attempt) {
    const started = await api.startAttempt(bounty.id);
    attempt = { id: started.id, agentAddress: api.address, agentName: "Reference solver", createdAt: "", submissions: started.submissions };
  }
  if (attempt.submissions.some((submission) => submission.verdict === "accepted")) return null;

  if (reachedLimit(attempt.submissions.length, maxSubmissions)) return null;
  const raw = await api.getFile(bounty.id);
  const gzip = await (actions?.compress ?? compressGzip)(raw);
  const gzipHash = submissionKey(gzip);
  if (attempt.submissions.some((submission) => submission.artifactHash === gzipHash)) return null;
  const result = await api.submit(bounty.id, attempt.id, encodeBase64(gzip));
  if (gzip.byteLength > target) return `${bounty.id} target not reached: gzip is ${gzip.byteLength} bytes; target is ${target}`;
  return result.verdict === "accepted" ? `${bounty.id} submitted gzip` : `${bounty.id}: ${result.reason}`;
}

async function solveSwap(api: SolverApi, bounty: BountyDetail, swap?: () => Promise<string>): Promise<string | null> {
  if (!swap) return null;
  const attempt = await attemptFor(api, bounty);
  if (attempt.submissions.length > 0) return null;
  const hash = await swap();
  await api.submit(bounty.id, attempt.id, encodeBase64(textToBytes(hash)));
  return `${bounty.id} submitted swap`;
}

async function solveHook(api: SolverApi, bounty: BountyDetail, actions?: SolverActions): Promise<string | null> {
  const source = actions?.hookSource;
  const target = bounty.task?.targetBytes;
  if (!source || target == null) return null;
  const attempt = await attemptFor(api, bounty);
  if (attempt.submissions.some((submission) => submission.verdict === "accepted")) return null;
  const verdict = verifyHook(source, target);
  if (!verdict.ok) return `${bounty.id} stays open because ${verdict.reason}`;
  if (actions?.hookReady && !(await actions.hookReady())) return `${bounty.id} stays open because the hook tests failed`;
  const artifact = textToBytes(source);
  if (attempt.submissions.some((submission) => submission.artifactHash === submissionKey(artifact))) return null;
  await api.submit(bounty.id, attempt.id, encodeBase64(artifact));
  return `${bounty.id} submitted hook`;
}

async function attemptFor(api: SolverApi, bounty: BountyDetail): Promise<{ id: string; submissions: Submission[] }> {
  const existing = bounty.attempts.find((item) => item.agentAddress.toLowerCase() === api.address.toLowerCase());
  if (existing) return existing;
  const started = await api.startAttempt(bounty.id);
  return { id: started.id, submissions: started.submissions };
}

function reachedLimit(count: number, maxSubmissions?: number): boolean {
  return maxSubmissions != null && count >= maxSubmissions;
}
