import { submissionKey } from "@dito/chain";
import type { BountyDetail, Submission } from "@dito/model";
import { compressGzip, encodeBase64, textToBytes } from "@dito/verifier";

export type SolverApi = {
  address: string;
  listFunded(): Promise<Array<{ id: string }>>;
  getBounty(id: string): Promise<BountyDetail>;
  register(): Promise<void>;
  startAttempt(id: string): Promise<{ id: string; submissions: Submission[] }>;
  submit(bountyId: string, attemptId: string, artifactBase64: string): Promise<Submission>;
};

export async function pollOnce(api: SolverApi, limits?: { maxSubmissions?: number }): Promise<string[]> {
  await api.register();
  const open = await api.listFunded();
  const notes: string[] = [];
  for (const item of open) {
    const bounty = await api.getBounty(item.id);
    if (bounty.status !== "funded" || !bounty.compression?.text) continue;
    if (Date.parse(bounty.deadline) <= Date.now()) continue;

    const note = await solveOne(api, bounty, limits?.maxSubmissions);
    if (note) notes.push(note);
  }
  return notes;
}

async function solveOne(api: SolverApi, bounty: BountyDetail, maxSubmissions?: number): Promise<string | null> {
  const text = bounty.compression?.text;
  const target = bounty.compression?.targetBytes;
  if (!text || target == null) return null;

  let attempt = bounty.attempts.find((item) => item.agentAddress.toLowerCase() === api.address.toLowerCase());
  if (!attempt) {
    const started = await api.startAttempt(bounty.id);
    attempt = { id: started.id, agentAddress: api.address, agentName: "Reference solver", createdAt: "", submissions: started.submissions };
  }
  if (attempt.submissions.some((submission) => submission.verdict === "accepted")) return null;

  const raw = textToBytes(text);
  const rawHash = submissionKey(raw);
  const submissions = [...attempt.submissions];
  let submittedNow = false;
  if (!submissions.some((submission) => submission.artifactHash === rawHash)) {
    if (reachedLimit(submissions.length, maxSubmissions)) return null;
    const rejected = await api.submit(bounty.id, attempt.id, encodeBase64(raw));
    submissions.push(rejected);
    submittedNow = true;
  }
  if (submissions.some((submission) => submission.verdict === "accepted")) return `${bounty.id} accepted`;
  if (reachedLimit(submissions.length, maxSubmissions)) {
    return submittedNow ? `${bounty.id} reached the submission limit` : null;
  }

  const gzip = await compressGzip(raw);
  if (gzip.byteLength > target) return `${bounty.id} stays open because gzip is ${gzip.byteLength} bytes`;
  const gzipHash = submissionKey(gzip);
  if (submissions.some((submission) => submission.artifactHash === gzipHash)) return null;
  await api.submit(bounty.id, attempt.id, encodeBase64(gzip));
  return `${bounty.id} submitted gzip`;
}

function reachedLimit(count: number, maxSubmissions?: number): boolean {
  return maxSubmissions != null && count >= maxSubmissions;
}
