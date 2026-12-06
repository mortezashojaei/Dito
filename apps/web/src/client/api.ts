import type { AgentProfile, FleetView, BountyDetail, BountyView, CheckoutSession, ConfigView, MachineView, StatsView, VerifierView } from "@dito/model";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError("Dito couldn't reach the server. Try again.", 0);
  }
  const text = await response.text();
  let payload: { error?: string; fields?: Record<string, string> } = {};
  try {
    payload = text ? (JSON.parse(text) as typeof payload) : {};
  } catch {
    payload = {};
  }
  if (!response.ok) throw new ApiError(payload.error || "Request failed", response.status, payload.fields ?? {});
  return payload as T;
}

const post = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({ method: "POST", body: JSON.stringify(body), headers });

export const fetchConfig = () => requestJson<ConfigView>("/api/config");
export const fetchVerifiers = () => requestJson<{ verifiers: VerifierView[] }>("/api/verifiers").then((body) => body.verifiers);
export const listBounties = () => requestJson<{ bounties: BountyView[] }>("/api/bounties").then((body) => body.bounties);
export const fetchBounty = (id: string) => requestJson<{ bounty: BountyDetail }>(`/api/bounties/${id}`).then((body) => body.bounty);
export const fetchMachine = () => requestJson<{ machine: MachineView }>("/api/machine").then((body) => body.machine);
export const fetchStats = () => requestJson<StatsView>("/api/stats");
export const fetchAgents = () => requestJson<{ agents: AgentProfile[]; fleet: FleetView | null }>("/api/agents");

export async function uploadFile(file: File): Promise<{ name: string; sha256: string; size: number }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return requestJson<{ file: { name: string; sha256: string; size: number } }>("/api/blobs", post({ name: file.name, base64: btoa(binary) })).then((body) => body.file);
}

export type CheckoutInput = {
  title: string;
  description: string;
  verifierId: string;
  params: Record<string, unknown>;
  network: string;
  rewardAmount: string;
  deadline: string;
  mode: "first" | "best";
  revealWindow: number;
  commitRequired?: boolean;
};

export const startCheckout = (input: CheckoutInput) => requestJson<{ session: CheckoutSession; token: string }>("/api/bounties/checkout", post(input));
export const readCheckout = (id: string, token: string) =>
  requestJson<{ session: CheckoutSession }>(`/api/bounties/checkout/${id}`, { headers: { authorization: `Bearer ${token}` } }).then((body) => body.session);
export const confirmCheckout = (sessionId: string, token: string, txHash?: string) =>
  requestJson<{ bounty: BountyView }>("/api/bounties", post({ sessionId, txHash }, { authorization: `Bearer ${token}` })).then((body) => body.bounty);

export const syncBounty = (id: string, txHash?: string) => requestJson<{ bounty: BountyView }>(`/api/bounties/${id}/sync`, post({ txHash }));
export const finalizeBounty = (id: string, txHash?: string) => requestJson<{ bounty: BountyView }>(`/api/bounties/${id}/finalize`, post({ txHash }));
export const refundBounty = (id: string, input: { txHash?: string; ownerToken?: string }) =>
  requestJson<{ bounty: BountyView }>(`/api/bounties/${id}/refund`, post({ txHash: input.txHash }, input.ownerToken ? { authorization: `Bearer ${input.ownerToken}` } : {}));
