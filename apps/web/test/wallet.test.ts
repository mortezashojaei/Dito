import { afterEach, describe, expect, it, vi } from "vitest";
import { refundWithWallet } from "../src/client/wallet";

const owner = "0x1111111111111111111111111111111111111111";
const stranger = "0x2222222222222222222222222222222222222222";
const escrow = "0x3333333333333333333333333333333333333333";
const hash = `0x${"ab".repeat(32)}`;
const input = { escrow, bountyId: "bounty", network: "sepolia", requester: owner } as const;
afterEach(() => vi.unstubAllGlobals());

function wallet(current: string) {
  const request = vi.fn(async ({ method }: { method: string }) => {
    if (method === "eth_requestAccounts") return [owner];
    if (method === "eth_accounts") return [current];
    if (method === "eth_sendTransaction") return hash;
    return null;
  });
  vi.stubGlobal("window", { ethereum: { request }, dispatchEvent: vi.fn() });
  return request;
}

describe("owner refund wallet", () => {
  it("rechecks the account after switching networks and refuses a different wallet", async () => {
    const request = wallet(stranger);
    await expect(refundWithWallet(input)).rejects.toThrow("wallet that funded");
    expect(request.mock.calls.some(([call]) => call.method === "eth_sendTransaction")).toBe(false);
  });

  it("requests a refund transaction only from the funding wallet", async () => {
    const request = wallet(owner);
    expect(await refundWithWallet(input)).toBe(hash);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "eth_sendTransaction", params: [expect.objectContaining({ from: owner, to: escrow })] }));
  });
});
