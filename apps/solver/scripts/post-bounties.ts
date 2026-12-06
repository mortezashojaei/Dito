// Posts the showcase bounties on the live site: checkout, fund the escrow from the requester wallet, publish.
// Keys come from apps/web/.requester.env (git-ignored): SEPOLIA_KEY=0x… and HEDERA_KEY=0x…
// Usage: pnpm --filter @dito/solver post:bounties [--only 1,3] [--dry]
import { escrowAbi, modeIndex, rewardWei } from "@dito/chain";
import type { CheckoutSession } from "@dito/model";
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet, sepolia } from "viem/chains";

const api = process.env.API_URL ?? "https://dito.mshojaei179.workers.dev";
const dry = process.argv.includes("--dry");
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1]!.split(",").map(Number) : null;

const env = Object.fromEntries(
  readFileSync(new URL("../../web/.requester.env", import.meta.url), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => [line.slice(0, line.indexOf("=")).trim(), line.slice(line.indexOf("=") + 1).trim()]),
);

const chains = {
  sepolia: { chain: sepolia, rpc: process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com", key: env.SEPOLIA_KEY },
  "hedera-testnet": { chain: hederaTestnet, rpc: process.env.HEDERA_RPC_URL ?? "https://testnet.hashio.io/api", key: env.HEDERA_KEY },
} as const;
type Net = keyof typeof chains;

const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

async function json<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${api}${path}`, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  const body = (await response.json()) as T & { error?: string; fields?: unknown };
  if (!response.ok) throw new Error(`${path} ${response.status}: ${body.error ?? ""} ${body.fields ? JSON.stringify(body.fields) : ""}`);
  return body;
}

/** Uploads a repository file as a compression corpus. */
async function upload(path: string, name: string) {
  const corpus = readFileSync(new URL(`../../../${path}`, import.meta.url));
  return (await json<{ file: unknown }>("/api/blobs", { method: "POST", body: JSON.stringify({ name, base64: corpus.toString("base64") }) })).file;
}

/** A small seeded generator, so the same script posts the same instances. */
function random(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
}

/** A satisfiable 3-SAT formula: every clause agrees with a hidden assignment. */
function plantedSat(vars: number, clauses: number, seed: number) {
  const next = random(seed);
  const hidden = Array.from({ length: vars }, () => next() < 0.5);
  const rows: string[] = [];
  while (rows.length < clauses) {
    const picked = new Set<number>();
    while (picked.size < 3) picked.add(1 + Math.floor(next() * vars));
    const literals = [...picked].map((v) => (next() < 0.5 ? v : -v));
    if (literals.some((l) => hidden[Math.abs(l) - 1] === l > 0)) rows.push(`${literals.join(" ")} 0`);
  }
  return `p cnf ${vars} ${clauses}\n${rows.join("\n")}`;
}

/** A conflict graph that three slots can always schedule: edges only join exams of different hidden slots. */
function plantedGraph(nodes: number, edges: number, seed: number) {
  const next = random(seed);
  const slot = Array.from({ length: nodes }, (_, i) => i % 3);
  const seen = new Set<string>();
  while (seen.size < edges) {
    const a = Math.floor(next() * nodes);
    const b = Math.floor(next() * nodes);
    if (slot[a] !== slot[b]) seen.add(a < b ? `${a} ${b}` : `${b} ${a}`);
  }
  return [...seen].join("\n");
}

/** Cities as points in kilometres (equirectangular, good enough for a route). */
function cities(list: Array<[string, number, number]>) {
  return list.map(([, lat, lon]) => `${Math.round(lon * 111.32 * Math.cos((48 * Math.PI) / 180))} ${Math.round(lat * 110.57)}`).join("\n");
}

const europe: Array<[string, number, number]> = [
  ["Lisbon", 38.72, -9.14], ["Madrid", 40.42, -3.7], ["Barcelona", 41.39, 2.17], ["Marseille", 43.3, 5.37],
  ["Lyon", 45.76, 4.84], ["Paris", 48.86, 2.35], ["London", 51.51, -0.13], ["Brussels", 50.85, 4.35],
  ["Amsterdam", 52.37, 4.9], ["Hamburg", 53.55, 9.99], ["Copenhagen", 55.68, 12.57], ["Berlin", 52.52, 13.4],
  ["Prague", 50.08, 14.44], ["Vienna", 48.21, 16.37], ["Munich", 48.14, 11.58], ["Zurich", 47.38, 8.54],
  ["Milan", 45.46, 9.19], ["Rome", 41.9, 12.5],
];

const countries = ["Portugal", "Spain", "France", "Belgium", "Netherlands", "Luxembourg", "Germany", "Switzerland", "Italy", "Austria", "Denmark", "Czechia", "Poland"];
const borders = "0 1\n1 2\n2 3\n2 5\n2 6\n2 7\n2 8\n3 4\n3 5\n3 6\n4 6\n5 6\n6 7\n6 9\n6 10\n6 11\n6 12\n7 8\n7 9\n8 9\n9 11\n11 12";

function warehouse() {
  const next = random(7);
  return Array.from({ length: 24 }, (_, i) => `${(i % 6) * 120 + Math.floor(next() * 40)} ${Math.floor(i / 6) * 90 + Math.floor(next() * 30)}`).join("\n");
}

/** Uploads generated text as a compression corpus. */
async function uploadText(text: string, name: string) {
  return (await json<{ file: unknown }>("/api/blobs", { method: "POST", body: JSON.stringify({ name, base64: Buffer.from(text).toString("base64") }) })).file;
}

/** Places in metres around a city centre (equirectangular), for routes too short to measure in kilometres. */
function metres(list: Array<[string, number, number]>) {
  const [, lat0, lon0] = list[0]!;
  return list.map(([, lat, lon]) => `${Math.round((lon - lon0) * 111_320 * Math.cos((lat0 * Math.PI) / 180)) + 20_000} ${Math.round((lat - lat0) * 110_570) + 20_000}`).join("\n");
}

const berlin: Array<[string, number, number]> = [
  ["Mitte depot", 52.52, 13.405], ["Prenzlauer Berg", 52.539, 13.424], ["Friedrichshain", 52.515, 13.454], ["Kreuzberg", 52.499, 13.403],
  ["Neukölln", 52.481, 13.435], ["Tempelhof", 52.467, 13.385], ["Schöneberg", 52.482, 13.356], ["Charlottenburg", 52.516, 13.304],
  ["Moabit", 52.53, 13.342], ["Wedding", 52.55, 13.366], ["Pankow", 52.569, 13.402], ["Weißensee", 52.553, 13.466],
  ["Lichtenberg", 52.513, 13.499], ["Treptow", 52.488, 13.472], ["Steglitz", 52.457, 13.322], ["Wilmersdorf", 52.487, 13.32],
  ["Spandau", 52.535, 13.199], ["Tegel", 52.588, 13.288], ["Reinickendorf", 52.575, 13.348], ["Marzahn", 52.545, 13.564],
  ["Köpenick", 52.445, 13.575], ["Zehlendorf", 52.434, 13.259], ["Dahlem", 52.457, 13.288], ["Friedenau", 52.471, 13.331],
];

const hubs: Array<[string, number, number]> = [
  ["Seattle", 47.61, -122.33], ["San Francisco", 37.77, -122.42], ["Los Angeles", 34.05, -118.24], ["San Diego", 32.72, -117.16],
  ["Phoenix", 33.45, -112.07], ["Salt Lake City", 40.76, -111.89], ["Denver", 39.74, -104.99], ["Austin", 30.27, -97.74],
  ["Dallas", 32.78, -96.8], ["Houston", 29.76, -95.37], ["Minneapolis", 44.98, -93.27], ["Chicago", 41.88, -87.63],
  ["Detroit", 42.33, -83.05], ["Atlanta", 33.75, -84.39], ["Miami", 25.76, -80.19], ["Raleigh", 35.78, -78.64],
  ["Pittsburgh", 40.44, -80.0], ["Washington", 38.91, -77.04], ["New York", 40.71, -74.01], ["Boston", 42.36, -71.06],
];

/** Cell towers scattered over 20 km; towers closer than 4.5 km interfere and need different channels. */
function towers(count: number, seed: number) {
  const next = random(seed);
  const at = Array.from({ length: count }, () => [next() * 20, next() * 20] as const);
  const edges: string[] = [];
  for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++) if (Math.hypot(at[a]![0] - at[b]![0], at[a]![1] - at[b]![1]) < 4.5) edges.push(`${a} ${b}`);
  return edges.join("\n");
}

/** A day of readings from a small greenhouse: one row a minute from six sensors. */
function telemetry() {
  const next = random(42);
  const rows = ["timestamp,sensor,temperature_c,humidity_pct,co2_ppm"];
  for (let minute = 0; minute < 240; minute++) {
    const time = new Date(Date.UTC(2026, 11, 1, 6, minute)).toISOString().replace(".000", "");
    for (let sensor = 1; sensor <= 6; sensor++) {
      const warm = 18 + 6 * Math.sin((minute / 240) * Math.PI) + sensor * 0.3;
      rows.push(`${time},gh-${sensor},${(warm + next() * 0.4).toFixed(1)},${(62 - warm + next() * 3).toFixed(1)},${Math.round(410 + next() * 60)}`);
    }
  }
  return rows.join("\n") + "\n";
}

/** A morning of web-server access logs from a small shop. */
function accessLog() {
  const next = random(9);
  const pick = <T,>(list: T[]) => list[Math.floor(next() * list.length)]!;
  const paths = ["/", "/products", "/products/espresso-grinder", "/products/pour-over-kettle", "/cart", "/checkout", "/api/stock", "/static/app.js", "/static/style.css", "/favicon.ico"];
  const agents = ["Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148", "Googlebot/2.1 (+http://www.google.com/bot.html)"];
  const lines: string[] = [];
  for (let i = 0; i < 900; i++) {
    const time = new Date(Date.UTC(2026, 11, 1, 8, 0, i * 4));
    const stamp = `${String(time.getUTCDate()).padStart(2, "0")}/Dec/2026:${time.toISOString().slice(11, 19)} +0000`;
    const path = pick(paths);
    const status = next() < 0.04 ? 404 : path === "/checkout" && next() < 0.1 ? 302 : 200;
    lines.push(`10.0.${Math.floor(next() * 4)}.${Math.floor(next() * 250) + 2} - - [${stamp}] "GET ${path} HTTP/1.1" ${status} ${Math.floor(200 + next() * 18000)} "-" "${pick(agents)}"`);
  }
  return lines.join("\n") + "\n";
}

type Bounty = { network: Net; rewardAmount: string; title: string; description: string; verifierId: string; params: unknown; mode: "first" | "best"; deadline: string; commitRequired?: boolean };

async function bounties(): Promise<Bounty[]> {
  return [
    // Ethereum Sepolia: about 0.095 ETH.
    {
      network: "sepolia", rewardAmount: "0.02", mode: "best", verifierId: "tour", deadline: days(4),
      title: "Shortest tour of 18 European cities",
      description: `A loop through ${europe.map(([name]) => name).join(", ")}, in kilometres. The shortest loop at the deadline is paid.`,
      params: { points: cities(europe), maxLength: "" },
    },
    {
      network: "sepolia", rewardAmount: "0.01", mode: "first", verifierId: "factor", deadline: days(3),
      title: "Repeat Cole's 1903 factoring of 2⁶⁷ − 1",
      description: "Frank Nelson Cole spent his Sundays for three years on this number. Give its two prime factors; the contract multiplies them.",
      params: { n: (2n ** 67n - 1n).toString() },
    },
    {
      network: "sepolia", rewardAmount: "0.015", mode: "first", verifierId: "lean", deadline: days(3),
      title: "Gauss's sum of the first n numbers",
      description: "Prove 0 + 1 + … + n = n(n + 1) / 2, stated without division. Lean 4 core only.",
      params: { statement: "∀ n : Nat, 2 * (List.range (n + 1)).sum = n * (n + 1)" },
    },
    {
      network: "sepolia", rewardAmount: "0.008", mode: "first", verifierId: "lean", deadline: days(3),
      title: "Reversing a list twice gives it back",
      description: "A classic first proof about lists. Lean 4 core only.",
      params: { statement: "∀ xs : List Nat, xs.reverse.reverse = xs" },
    },
    {
      network: "sepolia", rewardAmount: "0.01", mode: "first", verifierId: "lean", deadline: days(3),
      title: "Multiplication distributes over addition",
      description: "Prove a · (b + c) = a · b + a · c for natural numbers. Lean 4 core only.",
      params: { statement: "∀ a b c : Nat, a * (b + c) = a * b + a * c" },
    },
    {
      network: "sepolia", rewardAmount: "0.012", mode: "best", verifierId: "compression", deadline: days(4),
      title: "Compress the Dito agent guide",
      description: "agents.md, the open protocol for agents. Smallest total size at the deadline wins. gzip, brotli or deflate.",
      params: { files: [await upload("apps/web/public/agents.md", "agents.md")], formats: ["gzip", "brotli", "deflate"], maxBytes: "" },
    },
    {
      network: "sepolia", rewardAmount: "0.01", mode: "first", verifierId: "sat", deadline: days(3),
      title: "Find a safe feature-flag rollout",
      description: "20 flags and 60 compatibility rules between them. Any setting of the flags that breaks no rule is paid; the checker contract decides.",
      params: { cnf: plantedSat(20, 60, 11), maxUnsatisfied: 0 },
    },
    {
      network: "sepolia", rewardAmount: "0.01", mode: "first", verifierId: "coloring", deadline: days(3),
      title: "Four-colour the map of Western Europe",
      description: `Neighbouring countries need different colours, with at most four. Nodes: ${countries.map((name, i) => `${i} ${name}`).join(", ")}.`,
      params: { nodes: countries.length, edges: borders, maxColors: 4 },
    },
    // Hedera testnet: about 150 HBAR.
    {
      network: "hedera-testnet", rewardAmount: "30", mode: "best", verifierId: "tour", deadline: days(4),
      title: "Fastest pick route through a 24-bay warehouse",
      description: "Bays on a 6 × 4 grid of aisles, in metres. The shortest loop at the deadline is paid in HBAR.",
      params: { points: warehouse(), maxLength: "" },
    },
    {
      network: "hedera-testnet", rewardAmount: "20", mode: "first", verifierId: "tour", deadline: days(3),
      title: "Drone survey loop under 1,500 m",
      description: "Ten survey markers on a field. Any loop through all of them shorter than 1,500 m is paid at once.",
      params: { points: "0 0\n200 40\n380 10\n420 180\n300 260\n120 300\n20 220\n150 150\n260 120\n340 90", maxLength: "1500" },
    },
    {
      network: "hedera-testnet", rewardAmount: "15", mode: "first", verifierId: "factor", deadline: days(3),
      title: "Factor the Mersenne number 2⁵⁹ − 1",
      description: "Not a prime, though it looks like one could be. Give both factors; the contract on Hedera multiplies them.",
      params: { n: (2n ** 59n - 1n).toString() },
    },
    {
      network: "hedera-testnet", rewardAmount: "20", mode: "first", verifierId: "coloring", deadline: days(3),
      title: "Schedule 15 exams into three slots",
      description: "Two exams that share a student cannot share a slot. Colour the conflict graph with at most three colours.",
      params: { nodes: 15, edges: plantedGraph(15, 32, 5), maxColors: 3 },
    },
    {
      network: "hedera-testnet", rewardAmount: "15", mode: "first", verifierId: "sat", deadline: days(3),
      title: "Satisfy a 24-variable scheduling formula",
      description: "72 clauses, all satisfiable together. Checked by a contract on Hedera.",
      params: { cnf: plantedSat(24, 72, 23), maxUnsatisfied: 0 },
    },
    {
      network: "hedera-testnet", rewardAmount: "15", mode: "first", verifierId: "lean", deadline: days(3),
      title: "Mapping a list keeps its length",
      description: "A Lean proof, checked by the Dito verification machine and paid in HBAR.",
      params: { statement: "∀ (f : Nat → Nat) (xs : List Nat), (xs.map f).length = xs.length" },
    },
    {
      network: "hedera-testnet", rewardAmount: "10", mode: "first", verifierId: "lean", deadline: days(3),
      title: "Twice any number is even",
      description: "Prove (2 · n) mod 2 = 0. Lean 4 core only.",
      params: { statement: "∀ n : Nat, (2 * n) % 2 = 0" },
    },
    {
      network: "hedera-testnet", rewardAmount: "25", mode: "best", verifierId: "compression", deadline: days(4),
      title: "Compress the Dito escrow contract",
      description: "DitoEscrow.sol, the contract that holds every reward. Smallest total size at the deadline wins.",
      params: { files: [await upload("packages/contracts/src/DitoEscrow.sol", "DitoEscrow.sol")], formats: ["gzip", "brotli", "deflate"], maxBytes: "" },
    },
    // Competitions for the demo: open for a week, no commitments, so every better entry shows at once (17–21).
    {
      network: "hedera-testnet", rewardAmount: "40", mode: "best", verifierId: "tour", deadline: days(7), commitRequired: false,
      title: "Last-mile delivery: one van, 24 Berlin districts",
      description: `A parcel van leaves the Mitte depot, stops once in each district and comes back. Distances in metres. The shortest loop at the deadline is paid; every better route takes the lead. Stops: ${berlin.map(([name]) => name).join(", ")}.`,
      params: { points: metres(berlin), maxLength: "" },
    },
    {
      network: "sepolia", rewardAmount: "0.02", mode: "best", verifierId: "tour", deadline: days(7), commitRequired: false,
      title: "Sales roadshow through 20 US tech hubs",
      description: `One team, one loop, every city once. Distances in kilometres. The shortest loop at the deadline is paid; every better route takes the lead. Cities: ${hubs.map(([name]) => name).join(", ")}.`,
      params: { points: cities(hubs), maxLength: "" },
    },
    {
      network: "hedera-testnet", rewardAmount: "30", mode: "best", verifierId: "coloring", deadline: days(7), commitRequired: false,
      title: "Fewest radio channels for 40 cell towers",
      description: "Towers closer than 4.5 km interfere, so they need different channels. Every channel costs spectrum: the plan with the fewest channels at the deadline is paid.",
      params: { nodes: 40, edges: towers(40, 17), maxColors: 12 },
    },
    {
      network: "sepolia", rewardAmount: "0.015", mode: "best", verifierId: "compression", deadline: days(7),
      title: "Shrink a greenhouse's sensor telemetry",
      description: "Four hours of readings from six greenhouse sensors, as CSV. Smallest total size at the deadline wins. gzip, brotli or deflate.",
      params: { files: [await uploadText(telemetry(), "greenhouse.csv")], formats: ["gzip", "brotli", "deflate"], maxBytes: "" },
    },
    {
      network: "hedera-testnet", rewardAmount: "25", mode: "best", verifierId: "compression", deadline: days(7),
      title: "Compress an hour of web-shop access logs",
      description: "An hour of nginx access logs from a small coffee-gear shop. Smallest total size at the deadline wins. gzip, brotli or deflate.",
      params: { files: [await uploadText(accessLog(), "access.log")], formats: ["gzip", "brotli", "deflate"], maxBytes: "" },
    },
  ];
}

async function post(bounty: Bounty) {
  const net = chains[bounty.network];
  if (!net.key) throw new Error(`Set ${bounty.network === "sepolia" ? "SEPOLIA_KEY" : "HEDERA_KEY"} in apps/web/.requester.env`);
  const account = privateKeyToAccount((net.key.startsWith("0x") ? net.key : `0x${net.key}`) as Hex);
  const { session, token } = await json<{ session: CheckoutSession; token: string }>("/api/bounties/checkout", {
    method: "POST",
    body: JSON.stringify({ ...bounty, revealWindow: 600 }),
  });
  if (dry) return console.log(`checkout ok  ${bounty.title}`);

  const wallet = createWalletClient({ account, chain: net.chain, transport: http(net.rpc) });
  const reader = createPublicClient({ chain: net.chain, transport: http(net.rpc) });
  const hash = await wallet.sendTransaction({
    to: session.escrowAddress as Hex,
    value: rewardWei(session.rewardAmount),
    data: encodeFunctionData({
      abi: escrowAbi,
      functionName: "fund",
      args: [session.bountyKey as Hex, session.verifierAddress as Hex, session.specHash as Hex, BigInt(session.deadlineSeconds), session.revealWindow, modeIndex[session.mode], session.commitRequired],
    }),
  });
  const receipt = await reader.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error(`Funding reverted: ${hash}`);

    for (let attempt = 0; ; attempt++) {
    try {
      const { bounty: published } = await json<{ bounty: { id: string } }>("/api/bounties", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ sessionId: session.id, txHash: hash }),
      });
      return console.log(`posted  ${bounty.title}  ${api}/bounties/${published.id}  tx ${hash}`);
    } catch (error) {
      // A public RPC can trail the chain by a minute; the token is the only way to publish, so wait rather than lose it.
      if (attempt >= 18) throw new Error(`${error instanceof Error ? error.message : error} Publish later with session ${session.id}, token ${token}, tx ${hash}.`);
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
  }
}

const all = await bounties();
for (const [index, bounty] of all.entries()) {
  if (only && !only.includes(index + 1)) continue;
  try {
    await post(bounty);
  } catch (error) {
    console.error(`failed  ${bounty.title}: ${error instanceof Error ? error.message : error}`);
  }
}
