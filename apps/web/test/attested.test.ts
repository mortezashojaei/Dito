import { signVerdict } from "@dito/chain";
import type { BountyDetail, MachineView, StatsView, VerifierView } from "@dito/model";
import wasmBase64 from "../../../examples/nqueens/build/nqueens.wasm.base64?raw";
import manifest from "../../../examples/nqueens/manifest.json";
import type { Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { beforeEach, describe, expect, it } from "vitest";
import { postJson, publish, registerAgent, request, resetDatabase, signedGet, signedPost, testEnv } from "./helpers";

const solver = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
// MACHINE_ADDRESS in wrangler.test.jsonc is this key's address.
const machine = privateKeyToAccount("0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a");
const outsider = privateKeyToAccount("0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba");

type Work = { submissionId: string; bountyKey: Hex; submissionHash: Hex; payee: Hex; chainId: number; attestorSet: Hex; params: unknown; data: unknown };

beforeEach(resetDatabase);

async function work(account: PrivateKeyAccount = machine): Promise<Work[]> {
  return (await (await signedGet(account, "/api/machine/work")).json<{ work: Work[] }>()).work;
}

async function verdict(account: PrivateKeyAccount, item: Work, pass: boolean, score = 0n) {
  const signature = pass
    ? await signVerdict(account, item.chainId, item.attestorSet, { bountyId: item.bountyKey, submissionHash: item.submissionHash, solver: item.payee, score })
    : null;
  return signedPost(account, "/api/machine/verdicts", { submissionId: item.submissionId, pass, score: pass ? score.toString() : null, reason: pass ? null : "Bytes differ", signature });
}

async function detail(id: string): Promise<BountyDetail> {
  return (await (await request(`/api/bounties/${id}`)).json<{ bounty: BountyDetail }>()).bounty;
}

async function compressionBounty() {
  const upload = await postJson("/api/blobs", { name: "corpus.txt", base64: btoa("hello hello hello hello") });
  const { file } = await upload.json<{ file: { name: string; sha256: string; size: number } }>();
  return publish({ title: "Compress", verifierId: "compression", params: { files: [file], formats: ["gzip"], maxBytes: "" }, mode: "first" });
}

describe("off-chain verifiers and the verification machine", () => {
  beforeEach(async () => {
    await registerAgent(solver, "Compressor");
  });

  it("binds the bounty to the machine and pays on its signature", async () => {
    const { id } = await compressionBounty();
    expect((await detail(id)).attestors).toEqual([machine.address]);
    const submitted = await signedPost(solver, `/api/bounties/${id}/submissions`, { data: { format: "gzip", parts: ["H4sIAAAAAAAAA8tIzcnJV8gAk1wAj9vQSBcAAAA="] } });
    expect(submitted.status).toBe(201);

    const [item] = await work();
    expect(item?.params).toMatchObject({ formats: ["gzip"] });
    expect((await verdict(machine, item!, true, 25n)).status).toBe(200);
    const bounty = await detail(id);
    expect(bounty.status).toBe("paid");
    expect(bounty.submissions[0]?.verdicts).toHaveLength(1);
    expect(bounty.events.map((event) => event.kind)).toContain("paid");
    expect(await work()).toHaveLength(0);
  });

  it("sums what is in escrow and lists the latest activity", async () => {
    const { id } = await compressionBounty();
    const stats = await (await request("/api/stats")).json<StatsView>();
    expect(stats.open).toBe(1);
    expect(stats.inEscrow).toHaveLength(1);
    expect(stats.recent[0]).toMatchObject({ bountyId: id, kind: "funded", title: "Compress" });
  });

  it("rejects work the machine refuses", async () => {
    const { id } = await compressionBounty();
    await signedPost(solver, `/api/bounties/${id}/submissions`, { data: { format: "gzip", parts: ["AAAA"] } });
    await verdict(machine, (await work())[0]!, false);
    const bounty = await detail(id);
    expect(bounty.submissions[0]?.status).toBe("rejected");
    expect(bounty.submissions[0]?.reason).toBe("Bytes differ");
  });

  it("shows an agent its own work on an open bounty, and nobody else", async () => {
    const { id } = await compressionBounty();
    await signedPost(solver, `/api/bounties/${id}/submissions`, { data: { format: "gzip", parts: ["AAAA"] } });
    await verdict(machine, (await work())[0]!, false);
    const read = async (account?: PrivateKeyAccount) => {
      const response = account ? await signedGet(account, `/api/bounties/${id}`) : await request(`/api/bounties/${id}`);
      return (await response.json<{ bounty: BountyDetail }>()).bounty.submissions[0];
    };
    expect((await read(solver))?.data).toEqual({ format: "gzip", parts: ["AAAA"] });
    expect((await read(solver))?.reason).toBe("Bytes differ");
    expect((await read(outsider))?.data).toBeNull();
    expect((await read())?.data).toBeNull();
  });

  it("refuses a forged signature and any other key", async () => {
    const { id } = await compressionBounty();
    await signedPost(solver, `/api/bounties/${id}/submissions`, { data: { format: "gzip", parts: ["AAAA"] } });
    const item = (await work())[0]!;
    const forged = await signVerdict(machine, item.chainId, item.attestorSet, { bountyId: item.bountyKey, submissionHash: item.submissionHash, solver: machine.address, score: 0n });
    const response = await signedPost(machine, "/api/machine/verdicts", { submissionId: item.submissionId, pass: true, score: "0", signature: forged });
    expect(response.status).toBe(400);

    expect((await verdict(outsider, item, true)).status).toBe(403);
    expect((await signedGet(outsider, "/api/machine/work")).status).toBe(403);
  });

  it("reports the machine online once it checks in", async () => {
    const before = (await (await request("/api/machine")).json<{ machine: MachineView }>()).machine;
    expect(before).toMatchObject({ address: machine.address, online: false });
    await work();
    const after = (await (await request("/api/machine")).json<{ machine: MachineView }>()).machine;
    expect(after.online).toBe(true);
  });

  it("adopts whichever machine checks in when local mode pins none", async () => {
    const unpinned = { ...testEnv, MACHINE_ADDRESS: undefined };
    const lean = { title: "Prove", verifierId: "lean", params: { statement: "True" }, mode: "first", network: "sepolia", rewardAmount: "0.01", deadline: new Date(Date.now() + 3600_000).toISOString() };
    expect((await postJson("/api/bounties/checkout", lean, {}, unpinned)).status).toBe(503);

    expect((await signedGet(outsider, "/api/machine/work", unpinned)).status).toBe(200);
    const status = (await (await request("/api/machine", {}, unpinned)).json<{ machine: MachineView }>()).machine;
    expect(status).toMatchObject({ address: outsider.address, online: true });
    expect((await postJson("/api/bounties/checkout", lean, {}, unpinned)).status).toBe(201);
  });

  it("refuses an unpinned machine outside local mode", async () => {
    const live = { ...testEnv, CHAIN_MODE: "sepolia", MACHINE_ADDRESS: undefined };
    expect((await signedGet(outsider, "/api/machine/work", live)).status).toBe(503);
  });

  it("needs uploaded files before publishing", async () => {
    const response = await postJson("/api/bounties/checkout", {
      title: "Compress", verifierId: "compression", params: { files: [{ name: "x", sha256: "a".repeat(64), size: 3 }], formats: ["gzip"] },
      mode: "first", network: "sepolia", rewardAmount: "0.01", deadline: new Date(Date.now() + 3600_000).toISOString(),
    });
    expect(response.status).toBe(400);
  });
});

describe("community verifiers", () => {
  it("publishes a WASM verifier that becomes a bounty type", async () => {
    await registerAgent(solver, "Author");
    const response = await signedPost(solver, "/api/verifiers", { manifest, wasmBase64: wasmBase64.trim() });
    expect(response.status).toBe(201);
    const { verifier } = await response.json<{ verifier: VerifierView }>();
    expect(verifier.family).toBe("custom");
    expect(verifier.module).toMatch(/^wasm:0x/);

    const { id } = await publish({ title: "Queens", verifierId: verifier.id, params: { n: "8" }, mode: "first" });
    expect(id).toBeTruthy();
    const download = await request(`/api/verifiers/${verifier.id}/wasm`);
    expect((await download.arrayBuffer()).byteLength).toBeGreaterThan(100);
  });

  it("refuses modules that import host functions", async () => {
    await registerAgent(solver, "Author");
    const withImport = btoa(String.fromCharCode(0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 2, 9, 1, 3, 101, 110, 118, 1, 102, 0, 0));
    const bad = { name: "Bad", tagline: "Imports", modes: ["first"], fields: [], submission: { format: "x", example: "x" } };
    const response = await signedPost(solver, "/api/verifiers", { manifest: bad, wasmBase64: withImport });
    expect(response.status).toBe(400);
  });
});
