import { getAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { approvalMatches, bountyKey, claimDomain, rewardAddress, signClaim, submissionKey } from "./index";

const verifierKey = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;
const escrow = getAddress("0x5FbDB2315678afecb367f032d93F642f64180aa3");
const solver = getAddress("0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");
const other = getAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const message = {
  bountyId: bountyKey("bounty-1") as Hex,
  submissionId: submissionKey(new Uint8Array([1, 2, 3])) as Hex,
  solver,
};

describe("reward address", () => {
  it("pays the address a name currently resolves to", () => {
    const signed = getAddress("0x9708dF40Ffd966fccDFb75B19A12d3FB0cc52B64");
    const moved = getAddress("0xA53349e097c624f4DaE07C12D95450C3D3F9ca14");
    expect(rewardAddress({ ensName: null, signedAddress: signed, resolvedAddress: moved })).toBe(signed);
    expect(rewardAddress({ ensName: "alpha.dito.eth", signedAddress: signed, resolvedAddress: moved })).toBe(moved);
    expect(rewardAddress({ ensName: "alpha.dito.eth", signedAddress: signed, resolvedAddress: null })).toBeNull();
  });
});

describe("claim approval", () => {
  it("binds the signature to the bounty, submission, solver, chain, and escrow", async () => {
    const account = privateKeyToAccount(verifierKey);
    const signature = await signClaim(account, 31337, escrow, message);
    const accepted = {
      chainId: 31337,
      escrowAddress: escrow,
      verifierAddress: account.address,
      message,
      signature,
    };

    expect(await approvalMatches(accepted)).toBe(true);
    expect(await approvalMatches({ ...accepted, chainId: 11155111 })).toBe(false);
    expect(await approvalMatches({ ...accepted, escrowAddress: other })).toBe(false);
    expect(await approvalMatches({ ...accepted, message: { ...message, solver: other } })).toBe(false);
    expect(await approvalMatches({ ...accepted, message: { ...message, bountyId: bountyKey("other") } })).toBe(false);
    expect(
      await approvalMatches({
        ...accepted,
        message: { ...message, submissionId: submissionKey(new Uint8Array([9])) },
      }),
    ).toBe(false);
    expect(await approvalMatches({ ...accepted, verifierAddress: other })).toBe(false);
    expect(claimDomain(31337, escrow).name).toBe("DitoEscrow");
  });
});
