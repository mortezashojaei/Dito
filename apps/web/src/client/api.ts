import type { Bounty, BountyDraftInput } from "@dito/model";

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

export async function fetchBounty(id: string): Promise<Bounty> {
  const body = await requestJson<{ bounty: Bounty }>(`/api/bounties/${id}`);
  return body.bounty;
}

export async function createBounty(input: BountyDraftInput): Promise<{ bounty: Bounty; editToken: string }> {
  return requestJson("/api/bounties", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateBounty(id: string, input: BountyDraftInput, editToken: string): Promise<Bounty> {
  const body = await requestJson<{ bounty: Bounty }>(`/api/bounties/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
    headers: { authorization: `Bearer ${editToken}` },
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
