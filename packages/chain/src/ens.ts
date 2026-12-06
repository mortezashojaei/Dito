// ENSv2 on Sepolia: the agent fleet lives under one parent name, e.g. codec.dito.eth.
// Addresses: github.com/ensdomains/contracts-v2, contracts/docs/addresses/sepolia.md
import {
  bytesToHex,
  concatHex,
  createPublicClient,
  encodeFunctionData,
  decodeFunctionResult,
  getAddress,
  hexToBytes,
  http,
  isAddress,
  keccak256,
  namehash,
  numberToHex,
  parseAbi,
  toBytes,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { packetToBytes } from "viem/ens";
import { sepolia } from "viem/chains";

export const ensV2 = {
  // The v2 universal resolver. The default one viem knows (0xeeee…eeee) still resolves through ENSv1 only.
  universalResolver: "0x85edf8b6b7d4211e2b07aa687506b746357b92cf",
  ethRegistry: "0x67b728a792e789a8978b30cf1b3b641f19354b43",
  ethRegistrar: "0xa4449a0dd2b83007553d9b1d28b583a46a805a30",
  permissionedResolverImpl: "0x7e4b2d59938930168024201752ee5503df402303",
  userRegistryImpl: "0x840fa461059862ea466a711e8c98c8de732061c0",
  verifiableFactory: "0x118bc31a50d559f7015a8da26d54b3b030cdb70f",
  mockUsdc: "0xd3322b29a7bdee707d1684676f149bf41aa3422f",
} as const satisfies Record<string, Address>;

/** ERC-8004 identity registry on Sepolia. */
export const agentRegistry = { chainId: 11155111, address: "0x8004A818BFB912233c491871b3d84c89A494BD9e" as Address };

export const ensAbi = {
  ethRegistrar: parseAbi([
    "function isAvailable(string label) view returns (bool)",
    "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
    "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) view returns (bytes32)",
    "function commit(bytes32 commitment)",
    "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)",
  ]),
  registry: parseAbi([
    "function findOwner(string label) view returns (address)",
    "function findTokenId(string label) view returns (uint256)",
    "function getSubregistry(string label) view returns (address)",
    "function getResolver(string label) view returns (address)",
    "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)",
    "function unregister(uint256 anyId)",
    "function setParent(address parent, string label)",
  ]),
  resolver: parseAbi([
    "function initialize(address admin, uint256 roleBitmap, bytes[] setters)",
    "function multicall(bytes[] calls) returns (bytes[])",
    "function setAddr(bytes32 node, address addr_)",
    "function setAddr(bytes32 node, uint256 coinType, bytes addressBytes)",
    "function setText(bytes32 node, string key, string value)",
    "function setData(bytes32 node, string key, bytes value)",
    "function clearRecords(bytes32 node)",
    "function authorizeTextRoles(bytes toName, string key, address account, bool grant) returns (bool)",
    "function text(bytes32 node, string key) view returns (string)",
    "function data(bytes32 node, string key) view returns (bytes)",
    "function addr(bytes32 node, uint256 coinType) view returns (bytes)",
  ]),
  /** The coin-type overload of setAddr, apart so encoders cannot pick the wrong one. */
  setAddrCoin: parseAbi(["function setAddr(bytes32 node, uint256 coinType, bytes addressBytes)"]),
  userRegistry: parseAbi(["function initialize(address rootAccount, uint256 roleBitmap)"]),
  factory: parseAbi([
    "function deployProxy(address implementation, uint256 salt, bytes data) returns (address)",
    "event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)",
  ]),
  universalResolver: parseAbi(["function resolve(bytes name, bytes data) view returns (bytes, address)"]),
  erc20: parseAbi([
    "function mint(address to, uint256 amount)",
    "function approve(address spender, uint256 amount) returns (bool)",
    "function balanceOf(address) view returns (uint256)",
  ]),
  agentRegistry: parseAbi([
    "function register(string agentURI) returns (uint256)",
    "function setAgentURI(uint256 agentId, string newURI)",
    "function ownerOf(uint256 tokenId) view returns (address)",
    "function transferFrom(address from, address to, uint256 tokenId)",
    "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
  ]),
};

/** Every role, as EnhancedAccessControl encodes it (one bit per nybble). */
export const allRoles = BigInt("0x" + "1".repeat(64));
export const ethCoinType = 60n;
export const hederaCoinType = BigInt(0x80000000 + 296);

/** Text record keys. The first three are ENSIP-26; `dito.*` are Dito's own. */
export const recordKeys = {
  context: "agent-context",
  web: "agent-endpoint[web]",
  verifiers: "dito.verifiers",
  /** Written by the agent itself, through the delegated role the fleet owner grants it. */
  record: "dito.record",
  /** On the parent name: the labels of the fleet. */
  fleet: "dito.fleet",
  /** ENSIP-31 data record. */
  paymentPreference: "payment-preference",
} as const;

export const dnsEncode = (name: string): Hex => bytesToHex(packetToBytes(name));

// ERC-7930 interoperable addresses (EIP-155 chains only).
export function encodeInteropAddress(chainId: number, address: Address | null): Hex {
  const chainRef = hexToBytes(numberToHex(chainId));
  const target = address ? hexToBytes(address) : new Uint8Array();
  return concatHex(["0x0001", "0x0000", toHex(chainRef.length, { size: 1 }), bytesToHex(chainRef), toHex(target.length, { size: 1 }), bytesToHex(target)]);
}

export type PaymentEntry = { chainId: number; token: Address | null };

export function encodePaymentPreference(entries: PaymentEntry[]): Hex {
  return entries.length ? concatHex(entries.map((entry) => encodeInteropAddress(entry.chainId, entry.token))) : "0x";
}

/** ENSIP-31: parse every entry; any malformed entry voids the whole record. */
export function decodePaymentPreference(value: Hex): PaymentEntry[] {
  const bytes = hexToBytes(value);
  const entries: PaymentEntry[] = [];
  let at = 0;
  while (at < bytes.length) {
    if (at + 6 > bytes.length || bytes[at] !== 0 || bytes[at + 1] !== 1 || bytes[at + 2] !== 0 || bytes[at + 3] !== 0) return [];
    const refLength = bytes[at + 4]!;
    if (refLength === 0 || at + 5 + refLength + 1 > bytes.length) return [];
    const chainId = Number(BigInt(bytesToHex(bytes.slice(at + 5, at + 5 + refLength))));
    const targetLength = bytes[at + 5 + refLength]!;
    const start = at + 6 + refLength;
    if ((targetLength !== 0 && targetLength !== 20) || start + targetLength > bytes.length) return [];
    entries.push({ chainId, token: targetLength ? getAddress(bytesToHex(bytes.slice(start, start + targetLength))) : null });
    at = start + targetLength;
  }
  return entries;
}

/** ENSIP-25 key that links a name to its entry in an agent registry. */
export function registrationKey(agentId: bigint | number | string, registry = agentRegistry): string {
  return `agent-registration[${encodeInteropAddress(registry.chainId, registry.address)}][${agentId}]`;
}

export type FleetAgent = {
  name: string;
  label: string;
  address: Address | null;
  hederaAddress: Address | null;
  context: string;
  web: string;
  verifiers: string[];
  record: { paid: number; accepted: number; at: string } | null;
  paymentPreference: PaymentEntry[];
  agentId: string | null;
  /** ENSIP-12 avatar record, as written (a URL, ipfs:// or an NFT reference). */
  avatar: string;
};

export type Fleet = { parent: string; context: string; agents: FleetAgent[] };

const cache = new Map<string, { at: number; fleet: Fleet }>();

/** Reads the whole fleet from ENS through the universal resolver; nothing comes from a database. */
export async function readFleet(parent: string, rpcUrl?: string, maxAgeMs = 60_000): Promise<Fleet> {
  const cached = cache.get(parent);
  if (cached && Date.now() - cached.at < maxAgeMs) return cached.fleet;
  const client = createPublicClient({ chain: sepolia, transport: http(rpcUrl || "https://ethereum-sepolia-rpc.publicnode.com"), batch: { multicall: true } });
  const read = async <T>(name: string, data: Hex, decode: (raw: Hex) => T): Promise<T | null> => {
    try {
      const [raw] = await client.readContract({ address: ensV2.universalResolver, abi: ensAbi.universalResolver, functionName: "resolve", args: [dnsEncode(name), data] });
      return decode(raw);
    } catch {
      return null;
    }
  };
  const text = (name: string, key: string) =>
    read(name, encodeFunctionData({ abi: ensAbi.resolver, functionName: "text", args: [namehash(name), key] }), (raw) =>
      decodeFunctionResult({ abi: ensAbi.resolver, functionName: "text", data: raw }),
    );
  const dataRecord = (name: string, key: string) =>
    read(name, encodeFunctionData({ abi: ensAbi.resolver, functionName: "data", args: [namehash(name), key] }), (raw) =>
      decodeFunctionResult({ abi: ensAbi.resolver, functionName: "data", data: raw }),
    );
  const addr = (name: string, coinType: bigint) =>
    read(name, encodeFunctionData({ abi: ensAbi.resolver, functionName: "addr", args: [namehash(name), coinType] }), (raw) => {
      const bytes = decodeFunctionResult({ abi: ensAbi.resolver, functionName: "addr", data: raw });
      return bytes.length === 42 && isAddress(bytes) ? getAddress(bytes) : null;
    });

  const [fleetText, parentContext] = await Promise.all([text(parent, recordKeys.fleet), text(parent, recordKeys.context)]);
  const labels = [...new Set((fleetText ?? "").split(",").map((label) => label.trim().toLowerCase()).filter((label) => /^[a-z0-9-]{1,32}$/.test(label)))];
  const agents = await Promise.all(
    labels.map(async (label): Promise<FleetAgent> => {
      const name = `${label}.${parent}`;
      const [address, hederaAddress, context, web, verifiers, record, preference] = await Promise.all([
        addr(name, ethCoinType),
        addr(name, hederaCoinType),
        text(name, recordKeys.context),
        text(name, recordKeys.web),
        text(name, recordKeys.verifiers),
        text(name, recordKeys.record),
        dataRecord(name, recordKeys.paymentPreference),
      ]);
      const [agentId, avatar] = await Promise.all([findAgentId(name, text), text(name, "avatar")]);
      return {
        name,
        label,
        address,
        hederaAddress,
        context: context ?? "",
        web: web ?? "",
        verifiers: (verifiers ?? "").split(",").map((item) => item.trim()).filter(Boolean),
        record: parseRecord(record),
        paymentPreference: preference ? decodePaymentPreference(preference) : [],
        agentId,
        avatar: avatar ?? "",
      };
    }),
  );
  const fleet = { parent, context: parentContext ?? "", agents: agents.filter((agent) => agent.address) };
  cache.set(parent, { at: Date.now(), fleet });
  return fleet;
}

/** The ERC-8004 id is published in `dito.agent-id`; it only counts if the ENSIP-25 record for it is set too. */
async function findAgentId(name: string, text: (name: string, key: string) => Promise<string | null>): Promise<string | null> {
  const id = (await text(name, "dito.agent-id"))?.trim();
  if (!id || !/^\d+$/.test(id)) return null;
  return (await text(name, registrationKey(id))) ? id : null;
}

function parseRecord(value: string | null): FleetAgent["record"] {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as { paid?: unknown; accepted?: unknown; at?: unknown };
    return { paid: Number(parsed.paid) || 0, accepted: Number(parsed.accepted) || 0, at: typeof parsed.at === "string" ? parsed.at : "" };
  } catch {
    return null;
  }
}

/**
 * Where a chain's native asset sits in the agent's ENSIP-31 preference: 0 is most preferred.
 * The list is not exclusive, so a chain that is missing is still acceptable; it just ranks last (Infinity).
 */
export function nativeRank(preference: PaymentEntry[], chainId: number): number {
  const index = preference.filter((entry) => entry.token === null).findIndex((entry) => entry.chainId === chainId);
  return index === -1 ? Number.POSITIVE_INFINITY : index;
}

export const labelhash = (label: string): Hex => keccak256(toBytes(label));
