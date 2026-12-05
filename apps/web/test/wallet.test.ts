import { afterEach, describe, expect, it, vi } from "vitest";
import { fundWithWallet, refundWithWallet } from "../src/client/wallet";

const owner = "0x1111111111111111111111111111111111111111";
const stranger = "0x2222222222222222222222222222222222222222";
const escrow = "0x3333333333333333333333333333333333333333";
const hash = `0x${"ab".repeat(32)}`;
const input = { escrow, bountyId: "bounty", network: "sepolia", requester: owner } as const;
afterEach(() => vi.unstubAllGlobals());

function wallet(current: string) {
  const request = vi.fn(async ({ method }: { method: string }) => {
    if (method === "eth_chainId") return "0xaa36a7";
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


describe("payment network isolation", () => {
  const funding = { escrow, bountyId: "bounty", verifier: owner, rewardAmount: "0.01", deadline: "2027-01-01T00:00:00Z", network: "sepolia" } as const;
  it("does not ask to switch when Sepolia is already selected", async () => {
    const request = wallet(owner);
    await fundWithWallet(funding);
    expect(request.mock.calls.some(([call]) => call.method === "wallet_switchEthereumChain")).toBe(false);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "eth_sendTransaction", params: [expect.objectContaining({ chainId: "0xaa36a7" })] }));
  });

  it("refuses to send if switching to Sepolia leaves the wallet on Hedera", async () => {
    const request = wallet(owner);
    request.mockImplementation(async ({ method }) => {
      if (method === "eth_chainId") return "0x128";
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [owner];
      if (method === "eth_sendTransaction") return hash;
      return null;
    });
    await expect(fundWithWallet(funding)).rejects.toThrow("Sepolia");
    expect(request).toHaveBeenCalledWith({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xaa36a7" }] });
    expect(request.mock.calls.some(([call]) => call.method === "eth_sendTransaction")).toBe(false);
  });
});

describe("network switching boundaries", () => {
  const funding = { escrow, bountyId: "bounty", verifier: owner, rewardAmount: "0.01", deadline: "2027-01-01T00:00:00Z", network: "sepolia" } as const;
  it("adds and explicitly selects a missing chain before sending", async () => {
    const request = wallet(owner);
    let selected = "0x128";
    let switches = 0;
    request.mockImplementation(async ({ method }) => {
      if (method === "eth_chainId") return selected;
      if (method === "eth_accounts") return [owner];
      if (method === "wallet_switchEthereumChain") {
        if (++switches === 1) throw { code: 4902 };
        selected = "0xaa36a7";
      }
      if (method === "eth_sendTransaction") return hash;
      return null;
    });
    expect(await fundWithWallet(funding)).toBe(hash);
    expect(switches).toBe(2);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "wallet_addEthereumChain", params: [expect.objectContaining({ chainId: "0xaa36a7", chainName: "Sepolia" })] }));
  });

  it("does not add a network or send after a rejected switch", async () => {
    const request = wallet(owner);
    request.mockImplementation(async ({ method }) => {
      if (method === "eth_chainId") return "0x128";
      if (method === "wallet_switchEthereumChain") throw new Error("User rejected the request");
      return null;
    });
    await expect(fundWithWallet(funding)).rejects.toThrow("User rejected");
    expect(request.mock.calls.some(([call]) => ["eth_sendTransaction", "wallet_addEthereumChain"].includes(call.method))).toBe(false);
  });

  it("blocks a chain change just before transaction submission", async () => {
    const request = wallet(owner);
    let reads = 0;
    request.mockImplementation(async ({ method }) => {
      if (method === "eth_chainId") return ++reads < 3 ? "0xaa36a7" : "0x128";
      if (method === "eth_accounts") return [owner];
      if (method === "eth_sendTransaction") return hash;
      return null;
    });
    await expect(fundWithWallet(funding)).rejects.toThrow("No transaction was sent");
    expect(request.mock.calls.some(([call]) => call.method === "eth_sendTransaction")).toBe(false);
  });

  it("uses Hedera only for an explicitly selected Hedera payment", async () => {
    const request = wallet(owner);
    request.mockImplementation(async ({ method }) => {
      if (method === "eth_chainId") return "0x128";
      if (method === "eth_accounts") return [owner];
      if (method === "eth_sendTransaction") return hash;
      return null;
    });
    await fundWithWallet({ ...funding, network: "hedera-testnet" });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "eth_sendTransaction", params: [expect.objectContaining({ chainId: "0x128" })] }));
    expect(request.mock.calls.some(([call]) => call.method === "wallet_switchEthereumChain")).toBe(false);
  });
});
