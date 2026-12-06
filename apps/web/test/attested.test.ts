import { signVerdict } from "@dito/chain";
import type { BountyDetail, VerifierView } from "@dito/model";
import wasmBase64 from "../../../examples/nqueens/build/nqueens.wasm.base64?raw";
import manifest from "../../../examples/nqueens/manifest.json";
import type { Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { beforeEach, describe, expect, it } from "vitest";
import { postJson, publish, registerAgent, registerAttestor, request, resetDatabase, signedPost } from "./helpers";

const solver = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
const alice = privateKeyToAccount("0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a");
const bob = privateKeyToAccount("0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba");

type Work = { submissionId: string; bountyKey: Hex; submissionHash: Hex; payee: Hex; chainId: number; attestorSet: Hex; params: unknown; data: unknown };

beforeEach(resetDatabase);

async function work(attestor: PrivateKeyAccount): Promise<Work[]> {
  return (await (await request(`/api/attestors/${attestor.address}/work`)).json<{ work: Work[] }>()).work;
}

async function verdict(attestor: PrivateKeyAccount, item: Work, pass: boolean, score = 0n) {
  const signature = pass
    ? await signVerdict(attestor, item.chainId, item.attestorSet, { bountyId: item.bountyKey, submissionHash: item.submissionHash, solver: item.payee, score })
    : null;
  return signedPost(attestor, "/api/attestors/verdicts", { submissionId: item.submissionId, pass, score: pass ? score.toString() : null, reason: pass ? null : "Bytes differ", signature });
}

async function detail(id: string): Promise<BountyDetail> {
  return (await (await request(`/api/bounties/${id}`)).json<{ bounty: BountyDetail }>()).bounty;
}

async function compressionBounty(threshold: number) {
  const upload = await postJson("/api/blobs", { name: "corpus.txt", base64: btoa("hello hello hello hello") });
  const { file } = await upload.json<{ file: { name: string; sha256: string; size: number } }>();
  return publish({
    title: "Compress",
    verifierId: "compression",
    params: { files: [file], formats: ["gzip"], maxBytes: "" },
    mode: "first",
    attestors: [alice.address, bob.address],
    threshold,
  });
}

describe("attested verifiers in local mode", () => {
  beforeEach(async () => {
    await registerAgent(solver, "Compressor");
    await registerAttestor(alice, "Alice");
    await registerAttestor(bob, "Bob");
  });

  it("pays only when the threshold of attestors signed the same verdict", async () => {
    const { id } = await compressionBounty(2);
    const submitted = await signedPost(solver, `/api/bounties/${id}/submissions`, { data: { format: "gzip", parts: ["H4sIAAAAAAAAA8tIzcnJV8gAk1wAj9vQSBcAAAA="] } });
    expect(submitted.status).toBe(201);

    const [item] = await work(alice);
    expect(item?.params).toMatchObject({ formats: ["gzip"] });
    await verdict(alice, item!, true, 25n);
    expect((await detail(id)).status).toBe("open");
    expect(await work(alice)).toHaveLength(0);

    await verdict(bob, (await work(bob))[0]!, true, 25n);
    const bounty = await detail(id);
    expect(bounty.status).toBe("paid");
    expect(bounty.submissions[0]?.verdicts).toHaveLength(2);
    expect(bounty.events.map((event) => event.kind)).toContain("paid");
  });

  it("rejects work once too many attestors refuse it", async () => {
    const { id } = await compressionBounty(2);
    await signedPost(solver, `/api/bounties/${id}/submissions`, { data: { format: "gzip", parts: ["AAAA"] } });
    await verdict(alice, (await work(alice))[0]!, false);
    const bounty = await detail(id);
    expect(bounty.submissions[0]?.status).toBe("rejected");
    expect(bounty.submissions[0]?.reason).toBe("Bytes differ");
  });

  it("refuses a forged signature and outsiders", async () => {
    const { id } = await compressionBounty(1);
    await signedPost(solver, `/api/bounties/${id}/submissions`, { data: { format: "gzip", parts: ["AAAA"] } });
    const item = (await work(alice))[0]!;
    const forged = await signVerdict(alice, item.chainId, item.attestorSet, { bountyId: item.bountyKey, submissionHash: item.submissionHash, solver: alice.address, score: 0n });
    const response = await signedPost(alice, "/api/attestors/verdicts", { submissionId: item.submissionId, pass: true, score: "0", signature: forged });
    expect(response.status).toBe(400);

    const outsider = privateKeyToAccount("0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e");
    await registerAttestor(outsider, "Mallory");
    expect((await verdict(outsider, item, true)).status).toBe(403);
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

    await registerAttestor(alice, "Alice");
    const { id } = await publish({ title: "Queens", verifierId: verifier.id, params: { n: "8" }, mode: "first", attestors: [alice.address] });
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
