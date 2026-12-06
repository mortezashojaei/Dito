import { getAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import {
  bountyKey,
  commitmentOf,
  decodeAttestorSpec,
  encodeAttestorProof,
  encodeAttestorSpec,
  rewardAddress,
  signVerdict,
  verdictSigner,
} from "./index";

const set = getAddress("0x5FbDB2315678afecb367f032d93F642f64180aa3");

describe("attestor verdicts", () => {
  it("recovers the attestor that signed a verdict", async () => {
    const account = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
    const verdict = { bountyId: bountyKey("b"), submissionHash: bountyKey("s"), solver: account.address, score: 12n };
    const signature = await signVerdict(account, 296, set, verdict);
    expect(await verdictSigner(296, set, verdict, signature)).toBe(account.address);
    expect(await verdictSigner(11155111, set, verdict, signature)).not.toBe(account.address);
    expect(await verdictSigner(296, set, { ...verdict, score: 11n }, signature)).not.toBe(account.address);
  });

  it("round-trips the attestor spec", () => {
    const spec = { attestors: [set], threshold: 1, moduleHash: bountyKey("m"), paramsHash: bountyKey("p") };
    expect(decodeAttestorSpec(encodeAttestorSpec(spec))).toEqual(spec);
  });

  it("sorts signatures by signer", () => {
    const a = getAddress("0x00000000000000000000000000000000000000ff");
    const b = getAddress("0x0000000000000000000000000000000000000001");
    const proof = encodeAttestorProof({
      submissionHash: bountyKey("s"),
      score: 0n,
      signatures: [
        { signer: a, signature: "0xaa" },
        { signer: b, signature: "0xbb" },
      ],
    });
    expect(proof.indexOf("bb")).toBeLessThan(proof.lastIndexOf("aa"));
  });
});

describe("commitments", () => {
  it("binds the solver", () => {
    const proof: Hex = "0x1234";
    const salt = bountyKey("salt");
    expect(commitmentOf(bountyKey("b"), set, proof, salt)).not.toBe(commitmentOf(bountyKey("b"), getAddress("0x0000000000000000000000000000000000000001"), proof, salt));
  });
});

describe("reward address", () => {
  it("pays the address a name currently resolves to", () => {
    const signed = getAddress("0x9708dF40Ffd966fccDFb75B19A12d3FB0cc52B64");
    const moved = getAddress("0xA53349e097c624f4DaE07C12D95450C3D3F9ca14");
    expect(rewardAddress({ ensName: "alpha.dito.eth", signedAddress: signed, resolvedAddress: moved })).toBe(moved);
    expect(rewardAddress({ ensName: null, signedAddress: signed, resolvedAddress: null })).toBe(signed);
  });
});
