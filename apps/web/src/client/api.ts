import type { AgentProfile, Bounty, BountyDetail, BountyDraftInput, BountyUpdateInput, HostedLaunch, VerifierCheck, VerifierStats } from "@dito/model";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

export async function listBounties(): Promise<Bounty[]> {
  const body = await requestJson<{ bounties: Bounty[] }>("/api/bounties");
  return body.bounties;
}

export async function fetchBounty(id: string): Promise<BountyDetail> {
  const body = await requestJson<{ bounty: BountyDetail }>(`/api/bounties/${id}`);
  return body.bounty;
}

export async function createBounty(input: BountyDraftInput): Promise<{ bounty: Bounty; editToken: string }> {
  return requestJson("/api/bounties", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateBounty(id: string, input: BountyUpdateInput, editToken: string): Promise<Bounty> {
  const body = await requestJson<{ bounty: Bounty }>(`/api/bounties/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
    headers: { authorization: `Bearer ${editToken}` },
  });
  return body.bounty;
}

export async function fetchBountyFile(id: string): Promise<Uint8Array> {
  const response = await fetch(`/api/bounties/${id}/file`);
  if (!response.ok) throw new ApiError("Couldn't load the file.", response.status);
  return new Uint8Array(await response.arrayBuffer());
}

export type ChainConfig = {
  mode: "memory" | "sepolia" | "hedera";
  ready: boolean;
  chainId: number;
  escrowAddress: `0x${string}` | null;
  verifierAddress: `0x${string}` | null;
  hedera: {
    ready: boolean;
    chainId: number;
    escrowAddress: `0x${string}` | null;
    verifierAddress: `0x${string}` | null;
  };
};

export type VerifierProfile = {
  name: string;
  kind: string;
  address: string | null;
  checks: string[];
  trust: string;
  ready: boolean;
  activity: VerifierCheck[];
  stats: VerifierStats;
};

export async function fetchConfig(): Promise<ChainConfig> {
  return requestJson("/api/config");
}

export async function fetchVerifier(): Promise<VerifierProfile> {
  const verifiers = await fetchVerifiers();
  const first = verifiers[0];
  if (!first) throw new ApiError("Couldn't load.", 500);
  return first;
}

export async function fetchVerifiers(): Promise<VerifierProfile[]> {
  const body = await requestJson<{ verifier: VerifierProfile; verifiers?: VerifierProfile[] }>("/api/verifier");
  return body.verifiers ?? [body.verifier];
}

export async function fetchAgents(): Promise<AgentProfile[]> {
  const body = await requestJson<{ agents: AgentProfile[] }>("/api/agents");
  return body.agents;
}

export async function fetchHosted(): Promise<HostedLaunch | null> {
  const body = await requestJson<{ hosted: HostedLaunch | null }>("/api/agents/hosted");
  return body.hosted;
}

export async function launchHosted(input: { name: string; maxSubmissions: number }): Promise<HostedLaunch> {
  const body = await requestJson<{ hosted: HostedLaunch }>("/api/agents/hosted", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return body.hosted;
}

export async function stopHosted(): Promise<void> {
  await requestJson("/api/agents/hosted/stop", { method: "POST" });
}

export async function publishBounty(id: string, editToken: string): Promise<BountyDetail> {
  const body = await requestJson<{ bounty: BountyDetail }>(`/api/bounties/${id}/publish`, {
    method: "POST",
    headers: { authorization: `Bearer ${editToken}` },
  });
  return body.bounty;
}

export async function fundLocally(id: string, editToken: string): Promise<BountyDetail> {
  const body = await requestJson<{ bounty: BountyDetail }>(`/api/bounties/${id}/funding`, {
    method: "POST",
    body: "{}",
    headers: { authorization: `Bearer ${editToken}` },
  });
  return body.bounty;
}

export async function confirmFunding(id: string, txHash: string): Promise<BountyDetail> {
  const body = await requestJson<{ bounty: BountyDetail }>(`/api/bounties/${id}/funding`, {
    method: "POST",
    body: JSON.stringify({ txHash }),
  });
  return body.bounty;
}

export async function refundLocally(id: string, editToken: string): Promise<BountyDetail> {
  const body = await requestJson<{ bounty: BountyDetail }>(`/api/bounties/${id}/refund`, {
    method: "POST",
    body: "{}",
    headers: { authorization: `Bearer ${editToken}` },
  });
  return body.bounty;
}

export async function confirmRefund(id: string, txHash: string): Promise<BountyDetail> {
  const body = await requestJson<{ bounty: BountyDetail }>(`/api/bounties/${id}/refund`, {
    method: "POST",
    body: JSON.stringify({ txHash }),
  });
  return body.bounty;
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
  if (text) {
    try {
      payload = JSON.parse(text) as typeof payload;
    } catch {
      payload = {};
    }
  }

  if (!response.ok) {
    throw new ApiError(payload.error || "Request failed", response.status, payload.fields ?? {});
  }

  return payload as T;
}
