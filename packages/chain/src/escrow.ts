export const escrowAbi = [
  {
    type: "function",
    name: "fund",
    stateMutability: "payable",
    inputs: [
      { name: "bountyId", type: "bytes32" },
      { name: "verifier", type: "address" },
      { name: "deadline", type: "uint64" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "claim",
    stateMutability: "nonpayable",
    inputs: [
      { name: "bountyId", type: "bytes32" },
      { name: "submissionId", type: "bytes32" },
      { name: "solver", type: "address" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "refund",
    stateMutability: "nonpayable",
    inputs: [{ name: "bountyId", type: "bytes32" }],
    outputs: [],
  },
  {
    type: "function",
    name: "claimDigest",
    stateMutability: "view",
    inputs: [
      { name: "bountyId", type: "bytes32" },
      { name: "submissionId", type: "bytes32" },
      { name: "solver", type: "address" },
    ],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    type: "event",
    name: "Funded",
    inputs: [
      { name: "bountyId", type: "bytes32", indexed: true },
      { name: "requester", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "deadline", type: "uint64", indexed: false },
      { name: "verifier", type: "address", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Paid",
    inputs: [
      { name: "bountyId", type: "bytes32", indexed: true },
      { name: "submissionId", type: "bytes32", indexed: true },
      { name: "solver", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Refunded",
    inputs: [
      { name: "bountyId", type: "bytes32", indexed: true },
      { name: "requester", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
] as const;
