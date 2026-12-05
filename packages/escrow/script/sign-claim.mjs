import { getAddress, hashTypedData, keccak256, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const [mode, chainId, escrow, bountyId, submissionId, solver, privateKey] = process.argv.slice(2);
const message = {
  bountyId,
  submissionId,
  solver: getAddress(solver),
};
const domain = {
  name: "DitoEscrow",
  version: "1",
  chainId: Number(chainId),
  verifyingContract: getAddress(escrow),
};
const types = {
  Claim: [
    { name: "bountyId", type: "bytes32" },
    { name: "submissionId", type: "bytes32" },
    { name: "solver", type: "address" },
  ],
};

if (mode === "digest") {
  process.stdout.write(
    hashTypedData({
      domain,
      types,
      primaryType: "Claim",
      message,
    }),
  );
} else if (mode === "sign") {
  const account = privateKeyToAccount(privateKey);
  const signature = await account.signTypedData({ domain, types, primaryType: "Claim", message });
  process.stdout.write(signature);
} else if (mode === "ids") {
  process.stdout.write(`${keccak256(toBytes("bounty-1"))}\n${keccak256(toBytes("submission-1"))}`);
} else {
  console.error("Use digest, sign, or ids");
  process.exit(1);
}
