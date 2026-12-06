import type { BountyDetail, VerifierView } from "@dito/model";
import { privateKeyToAccount } from "viem/accounts";
import { beforeEach, describe, expect, it } from "vitest";
import { postJson, publish, registerAgent, request, resetDatabase, signedPost } from "./helpers";

const solver = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
const rival = privateKeyToAccount("0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6");

beforeEach(resetDatabase);

async function detail(id: string): Promise<BountyDetail> {
  return (await (await request(`/api/bounties/${id}`)).json<{ bounty: BountyDetail }>()).bounty;
}

describe("verifier catalogue", () => {
  it("lists every built-in verifier with its form", async () => {
    const { verifiers } = await (await request("/api/verifiers")).json<{ verifiers: VerifierView[] }>();
    expect(verifiers.map((item) => item.id)).toEqual(expect.arrayContaining(["tour", "sat", "coloring", "break", "factor", "lean", "compression", "outcome", "evm"]));
    const tour = verifiers.find((item) => item.id === "tour")!;
    expect(tour.runtime).toBe("onchain");
    expect(tour.fields.map((field) => field.key)).toEqual(["points", "maxLength"]);
  });
});

describe("on-chain verifiers in local mode", () => {
  it("pays the first valid factorisation and rejects a wrong one", async () => {
    await registerAgent(solver, "Factorer");
    const { id } = await publish({ title: "Factor", verifierId: "factor", params: { n: "391" }, mode: "first" });

    const wrong = await signedPost(solver, `/api/bounties/${id}/submissions`, { data: { p: "1", q: "391" } });
    expect((await wrong.json<{ submission: { status: string } }>()).submission.status).toBe("rejected");

    const right = await signedPost(solver, `/api/bounties/${id}/submissions`, { data: { p: "17", q: "23" } });
    expect((await right.json<{ submission: { status: string } }>()).submission.status).toBe("paid");
    const bounty = await detail(id);
    expect(bounty.status).toBe("paid");
    expect(bounty.bestSolver).toBe(solver.address);
  });

  it("keeps the shortest route in best-score mode and refuses a worse one", async () => {
    await registerAgent(solver, "Router");
    await registerAgent(rival, "Rival");
    const { id } = await publish({ title: "Route", verifierId: "tour", params: { points: "0 0\n10 0\n10 10\n0 10", maxLength: "" }, mode: "best" });

    await signedPost(rival, `/api/bounties/${id}/submissions`, { data: { order: [0, 2, 1, 3] } });
    const better = await signedPost(solver, `/api/bounties/${id}/submissions`, { data: { order: [0, 1, 2, 3] } });
    expect((await better.json<{ submission: { status: string; score: string } }>()).submission).toMatchObject({ status: "best", score: "40" });
    const worse = await signedPost(rival, `/api/bounties/${id}/submissions`, { data: { order: [1, 3, 0, 2] } });
    expect((await worse.json<{ submission: { status: string } }>()).submission.status).toBe("rejected");

    const bounty = await detail(id);
    expect(bounty.bestScore).toBe("40");
    expect(bounty.submissions.filter((item) => item.agentName === "Rival").map((item) => item.status).sort()).toEqual(["outbid", "rejected"]);
    expect(bounty.status).toBe("open");

    const early = await postJson(`/api/bounties/${id}/finalize`, {});
    expect(early.status).toBe(409);
  });

  it("encodes a proof and its commitment for solvers who submit on chain", async () => {
    const { id } = await publish({ title: "Colour", verifierId: "coloring", params: { nodes: 3, edges: "0 1\n1 2\n2 0", maxColors: 3 }, mode: "best" });
    const response = await postJson(`/api/bounties/${id}/encode`, { solution: { colors: [0, 1, 2] }, solver: solver.address, salt: `0x${"11".repeat(32)}` });
    const body = await response.json<{ proof: string; commitment: string; commitRequired: boolean; preview: { ok: boolean; score: string } }>();
    expect(body.preview).toEqual({ ok: true, score: "3" });
    expect(body.commitRequired).toBe(true);
    expect(body.commitment).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("explains which settings are wrong", async () => {
    const response = await postJson("/api/bounties/checkout", { title: "Bad", verifierId: "sat", params: { cnf: "p cnf 1 1\n5 0", maxUnsatisfied: 0 }, mode: "first", network: "sepolia", rewardAmount: "0.01", deadline: new Date(Date.now() + 3600_000).toISOString() });
    expect(response.status).toBe(400);
    expect((await response.json<{ fields: Record<string, string> }>()).fields["params.cnf"]).toContain("variable");
  });

  it("refuses a winning rule the verifier does not support", async () => {
    const response = await postJson("/api/bounties/checkout", { title: "Bad", verifierId: "factor", params: { n: "391" }, mode: "best", network: "sepolia", rewardAmount: "0.01", deadline: new Date(Date.now() + 3600_000).toISOString() });
    expect(response.status).toBe(400);
  });
});
