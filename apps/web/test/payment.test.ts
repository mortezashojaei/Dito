import { bountyKey, deadlineSeconds, escrowAbi, rewardWei } from "@dito/chain";
import type { PaymentSession } from "@dito/model";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { encodeAbiParameters, encodeEventTopics, TransactionReceiptNotFoundError, type Hex } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/worker/app";
import type { Env } from "../src/worker/env";

const rpc = vi.hoisted(() => ({ receipt: vi.fn() }));
vi.mock("viem", async (original) => ({
  ...await original<typeof import("viem")>(),
  createPublicClient: () => ({ getTransactionReceipt: rpc.receipt }),
}));
const testEnv = env as typeof env & Env & { TEST_MIGRATIONS: D1Migration[] };
const liveEnv: Env = { ...testEnv, CHAIN_MODE: "sepolia" };
const txHash = `0x${"12".repeat(32)}` as Hex;
const requester = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as const;
const other = "0x0000000000000000000000000000000000000001" as const;

beforeEach(async () => {
  rpc.receipt.mockReset();
  for (const table of ["payment_sessions", "events", "submissions", "attempts", "hosted_agents", "agents", "chain_receipts", "memory_escrow", "bounties", "d1_migrations"]) {
    await testEnv.DB.exec(`DROP TABLE IF EXISTS ${table}`);
  }
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});
async function prepare(bindings = liveEnv, rewardNetwork = "sepolia") {
  const response = await app.request("https://dito.test/api/bounties/checkout", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Paid offer", verifier: "compression", rewardNetwork,
      rewardAmount: "0.05", fileName: "sample.txt", fileBase64: btoa("content"), targetBytes: 50,
      deadline: new Date(Date.now() + 86400000).toISOString() }),
  }, bindings);
  expect(response.status).toBe(201);
  return response.json<{ session: PaymentSession; token: string }>();
}
function confirm(session: PaymentSession, token: string, hash: string | undefined = txHash, bindings = liveEnv) {
  return app.request("https://dito.test/api/bounties", {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ sessionId: session.id, txHash: hash }),
  }, bindings);
}
function receipt(session: PaymentSession, overrides: { amount?: bigint; deadline?: bigint; verifier?: Hex; bountyId?: Hex; escrow?: Hex } = {}) {
  return { status: "success", logs: [{
    address: overrides.escrow ?? session.escrowAddress,
    topics: encodeEventTopics({ abi: escrowAbi, eventName: "Funded", args: {
      bountyId: overrides.bountyId ?? bountyKey(session.id), requester,
    } }),
    data: encodeAbiParameters([{ type: "uint256" }, { type: "uint64" }, { type: "address" }], [
      overrides.amount ?? rewardWei(session.rewardAmount),
      overrides.deadline ?? BigInt(deadlineSeconds(session.deadline)),
      overrides.verifier ?? session.verifierAddress,
    ]),
  }] };
}
async function count() {
  return (await testEnv.DB.prepare("SELECT COUNT(*) AS n FROM bounties").first<{ n: number }>())?.n;
}

describe("verified payment before publication", () => {
  it("does not publish without payment, for a pending transaction, or for a reverted transaction", async () => {
    const { session, token } = await prepare();
    const missing = await app.request("https://dito.test/api/bounties", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ sessionId: session.id }),
    }, liveEnv);
    expect(missing.status).toBe(402);
    rpc.receipt.mockRejectedValue(new TransactionReceiptNotFoundError({ hash: txHash }));
    expect((await confirm(session, token)).status).toBe(425);
    rpc.receipt.mockResolvedValue({ status: "reverted", logs: [] });
    expect((await confirm(session, token)).status).toBe(422);
    expect(await count()).toBe(0);
    rpc.receipt.mockResolvedValue(receipt(session));
    expect((await confirm(session, token)).status).toBe(201);
    expect(await count()).toBe(1);
  });

  it.each(["amount", "deadline", "verifier", "bountyId", "escrow"] as const)("rejects mismatched %s", async (field) => {
    const { session, token } = await prepare();
    const bad = { amount: 1n, deadline: 1n, verifier: other, bountyId: txHash, escrow: other };
    rpc.receipt.mockResolvedValue(receipt(session, { [field]: bad[field] }));
    expect((await confirm(session, token)).status).toBe(400);
    expect(await count()).toBe(0);
  });

  it("publishes only once across concurrent and later retries, retaining confirmed terms", async () => {
    const { session, token } = await prepare();
    rpc.receipt.mockResolvedValue(receipt(session));
    const responses = await Promise.all([confirm(session, token), confirm(session, token)]);
    expect(responses.every((response) => response.ok)).toBe(true);
    expect(await count()).toBe(1);
    const retry = await confirm(session, token);
    expect(retry.status).toBe(200);
    const { bounty } = await retry.json<{ bounty: { status: string; requesterAddress: string; fundTx: string; events: unknown[] } }>();
    expect(bounty.status).toBe("funded");
    expect(bounty.requesterAddress.toLowerCase()).toBe(requester.toLowerCase());
    expect(bounty.fundTx).toBe(txHash);
    expect(bounty.events).toHaveLength(1);
    // A receipt for a different payment session cannot pay for another bounty.
    const second = await prepare();
    expect((await confirm(second.session, second.token)).status).toBe(400);
    expect(await count()).toBe(1);
  });

  it("recovers a confirmed payment even after the deadline", async () => {
    const { session, token } = await prepare();
    // Checkout data is server-owned; this simulates time passing without expiring the receipt.
    const row = await testEnv.DB.prepare("SELECT data FROM payment_sessions WHERE id = ?").bind(session.id).first<{ data: string }>();
    const checkout = JSON.parse(row!.data);
    checkout.bounty.deadline = new Date(Date.now() - 1000).toISOString();
    await testEnv.DB.prepare("UPDATE payment_sessions SET data = ? WHERE id = ?").bind(JSON.stringify(checkout), session.id).run();
    rpc.receipt.mockResolvedValue(receipt({ ...session, deadline: checkout.bounty.deadline }));
    expect((await confirm(session, token)).status).toBe(201);
  });

  it("verifies Hedera tinybar receipts and recovers publication without another payment", async () => {
    const hederaEnv = { ...liveEnv, HEDERA_PRIVATE_KEY: testEnv.VERIFIER_PRIVATE_KEY,
      HEDERA_ESCROW_ADDRESS: testEnv.ESCROW_ADDRESS };
    const { session, token } = await prepare(hederaEnv, "hedera-testnet");
    expect(session.mode).toBe("hedera");
    // Hedera contracts emit tinybars (8 decimals), not RPC weibars (18).
    rpc.receipt.mockResolvedValue(receipt(session, { amount: 5_000_000n }));
    // A mismatched amount must still be rejected, including a weibar-valued log.
    for (const amount of [4_999_999n, 5_000_001n, rewardWei(session.rewardAmount)]) {
      rpc.receipt.mockResolvedValue(receipt(session, { amount }));
      expect((await confirm(session, token, txHash, hederaEnv)).status).toBe(400);
      expect(await count()).toBe(0);
    }
    rpc.receipt.mockResolvedValue(receipt(session, { amount: 5_000_000n }));
    expect((await confirm(session, token, txHash, hederaEnv)).status).toBe(201);
    expect((await confirm(session, token, txHash, hederaEnv)).status).toBe(200);
    expect(await count()).toBe(1);
  });
});


describe("refund confirmation recovery", () => {
  it("waits for receipts, handles reverts, and confirms a successful refund idempotently", async () => {
    const { session, token } = await prepare();
    rpc.receipt.mockResolvedValue(receipt(session));
    expect((await confirm(session, token)).status).toBe(201);
    const refundHash = `0x${"34".repeat(32)}` as Hex;
    const refund = () => app.request(`https://dito.test/api/bounties/${session.id}/refund`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ txHash: refundHash }),
    }, liveEnv);
    rpc.receipt.mockRejectedValue(new TransactionReceiptNotFoundError({ hash: refundHash }));
    expect((await refund()).status).toBe(425);
    rpc.receipt.mockResolvedValue({ status: "reverted", logs: [] });
    expect((await refund()).status).toBe(422);
    rpc.receipt.mockResolvedValue({ status: "success", logs: [{
      address: session.escrowAddress,
      topics: encodeEventTopics({ abi: escrowAbi, eventName: "Refunded", args: { bountyId: bountyKey(session.id), requester } }),
      data: encodeAbiParameters([{ type: "uint256" }], [rewardWei(session.rewardAmount)]),
    }] });
    expect((await refund()).status).toBe(200);
    expect((await refund()).status).toBe(200);
    const events = await testEnv.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE bounty_id = ? AND kind = 'refunded'").bind(session.id).first<{ n: number }>();
    expect(events?.n).toBe(1);
  });
});
