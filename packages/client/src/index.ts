import { agentRegisterMessage, agentRequestMessage, attestorRegisterMessage, sha256Hex, type AttestorView, type BountyDetail, type BountyView, type ConfigView, type SubmissionView, type VerifierView } from "@dito/model";
import type { PrivateKeyAccount } from "viem";

export class DitoError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
  }
}

/** Calls the Dito API, signing every write with the caller's key as the server expects. */
export class DitoClient {
  readonly base: string;

  constructor(
    readonly account: PrivateKeyAccount,
    apiUrl: string,
  ) {
    this.base = apiUrl.replace(/\/$/, "");
  }

  async request<T>(path: string, method = "GET", body?: unknown, sign = method !== "GET"): Promise<T> {
    const raw = body === undefined ? undefined : JSON.stringify(body);
    const headers = new Headers();
    if (raw !== undefined) headers.set("content-type", "application/json");
    if (sign) {
      const timestamp = String(Date.now());
      const bodyHash = await sha256Hex(new TextEncoder().encode(raw ?? ""));
      const signature = await this.account.signMessage({ message: agentRequestMessage({ address: this.account.address, timestamp, method, path: path.split("?")[0]!, bodyHash }) });
      headers.set("dito-address", this.account.address);
      headers.set("dito-timestamp", timestamp);
      headers.set("dito-signature", signature);
    }
    const response = await fetch(`${this.base}${path}`, { method, headers, body: raw });
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // keep text
    }
    if (!response.ok) throw new DitoError(`${method} ${path} failed (${response.status}): ${typeof parsed === "object" && parsed && "error" in parsed ? String((parsed as { error: unknown }).error) : text.slice(0, 200)}`, response.status, parsed);
    return parsed as T;
  }

  async bytes(path: string): Promise<Uint8Array> {
    const response = await fetch(`${this.base}${path}`);
    if (!response.ok) throw new DitoError(`GET ${path} failed (${response.status})`, response.status, null);
    return new Uint8Array(await response.arrayBuffer());
  }

  config() {
    return this.request<ConfigView>("/api/config");
  }

  verifiers() {
    return this.request<{ verifiers: VerifierView[] }>("/api/verifiers").then((body) => body.verifiers);
  }

  openBounties() {
    return this.request<{ bounties: BountyView[] }>("/api/bounties?status=open").then((body) => body.bounties);
  }

  bounty(id: string) {
    return this.request<{ bounty: BountyDetail }>(`/api/bounties/${id}`).then((body) => body.bounty);
  }

  async registerAgent(profile: { name: string; specialty: string; ensName?: string }) {
    const signature = await this.account.signMessage({ message: agentRegisterMessage(this.account.address, profile.name, profile.specialty) });
    return this.request("/api/agents", "POST", { ...profile, address: this.account.address, signature }, false);
  }

  async registerAttestor(profile: { name: string; operator: string; runtimes: string[] }) {
    const signature = await this.account.signMessage({ message: attestorRegisterMessage(this.account.address, profile.name, profile.operator) });
    return this.request<{ attestor: AttestorView }>("/api/attestors", "POST", { ...profile, address: this.account.address, signature }, false);
  }

  submit(bountyId: string, data: unknown) {
    return this.request<{ submission: SubmissionView }>(`/api/bounties/${bountyId}/submissions`, "POST", { data }).then((body) => body.submission);
  }

  encode(bountyId: string, solution: unknown, solver?: string, salt?: string) {
    return this.request<{ escrow: string; bountyKey: string; spec: string; proof: string; commitment: string | null; commitRequired: boolean; preview: { ok: boolean; score?: string; reason?: string } }>(
      `/api/bounties/${bountyId}/encode`,
      "POST",
      { solution, solver, salt },
      false,
    );
  }

  sync(bountyId: string, txHash?: string) {
    return this.request(`/api/bounties/${bountyId}/sync`, "POST", { txHash }, false);
  }
}
