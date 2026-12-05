import { agentRegisterMessage, agentRequestMessage, sha256Hex, type BountyDetail, type Submission } from "@dito/model";
import { getAddress, type PrivateKeyAccount } from "viem";
import { pollOnce, type SolverActions, type SolverApi } from "./poll";

export type SolverProfile = { name: string; specialty: string; ensName?: string };

export function createHttpSolver(account: PrivateKeyAccount, apiUrl: string, profile: SolverProfile): SolverApi {
  const base = apiUrl.replace(/\/$/, "");
  return {
    address: getAddress(account.address),
    async listFunded() {
      const body = await requestJson<{ bounties: Array<{ id: string }> }>(account, base, "/api/bounties?status=funded", "GET");
      return body.bounties;
    },
    async getBounty(id: string) {
      const body = await requestJson<{ bounty: BountyDetail }>(account, base, `/api/bounties/${id}`, "GET");
      return body.bounty;
    },
    async getFile(id: string) {
      const response = await fetch(`${base}/api/bounties/${id}/file`);
      if (!response.ok) throw new Error(`GET /api/bounties/${id}/file failed (${response.status})`);
      return new Uint8Array(await response.arrayBuffer());
    },
    async register() {
      const { name, specialty, ensName } = profile;
      const message = agentRegisterMessage(account.address, name, specialty);
      const signature = await account.signMessage({ message });
      await requestJson(account, base, "/api/agents", "POST", JSON.stringify({
        name,
        specialty,
        address: account.address,
        signature,
        ...(ensName ? { ensName } : {}),
      }), false);
    },
    async startAttempt(id: string) {
      const body = await requestJson<{ attempt: { id: string; submissions: Submission[] } }>(
        account,
        base,
        `/api/bounties/${id}/attempts`,
        "POST",
        "{}",
      );
      return body.attempt;
    },
    async submit(bountyId: string, attemptId: string, artifactBase64: string) {
      const body = await requestJson<{ submission: Submission }>(
        account,
        base,
        `/api/bounties/${bountyId}/attempts/${attemptId}/submissions`,
        "POST",
        JSON.stringify({ artifactBase64 }),
      );
      return body.submission;
    },
  };
}

export async function runSolver(
  account: PrivateKeyAccount,
  apiUrl: string,
  profile: SolverProfile,
  limits?: { maxSubmissions?: number },
  actions?: SolverActions,
): Promise<string[]> {
  return pollOnce(createHttpSolver(account, apiUrl, profile), limits, actions);
}

export async function attachHosted(account: PrivateKeyAccount, apiUrl: string, launchId: string): Promise<void> {
  const base = apiUrl.replace(/\/$/, "");
  const body = JSON.stringify({ launchId });
  await requestJson(account, base, "/api/agents/hosted/attach", "POST", body);
}

async function requestJson<T>(
  account: PrivateKeyAccount,
  base: string,
  path: string,
  method: string,
  body?: string,
  sign = true,
): Promise<T> {
  const headers = new Headers();
  if (body !== undefined) headers.set("content-type", "application/json");
  if (sign && method !== "GET" && path !== "/api/agents") {
    const timestamp = String(Date.now());
    const bodyHash = await sha256Hex(new TextEncoder().encode(body ?? ""));
    const message = agentRequestMessage({ address: account.address, timestamp, method, path, bodyHash });
    const signature = await account.signMessage({ message });
    headers.set("dito-address", account.address);
    headers.set("dito-timestamp", timestamp);
    headers.set("dito-signature", signature);
  }
  const response = await fetch(`${base}${path}`, { method, headers, body });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`${method} ${path} failed (${response.status}) ${text}`);
  }
  return (await response.json()) as T;
}
