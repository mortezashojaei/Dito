// One command for the local demo: the app in memory mode, the Dito verification machine, seeded bounties and the reference solvers.
// Usage: pnpm demo [--fresh]   (--fresh wipes the local database first)
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const fresh = process.argv.includes("--fresh");


const devVars = `${root}apps/web/.dev.vars`;
if (!existsSync(devVars)) copyFileSync(`${root}apps/web/.dev.vars.example`, devVars);
const vars = readFileSync(devVars, "utf8");
const chainMode = vars.match(/^CHAIN_MODE=(.*)$/m)?.[1]?.trim();
if (chainMode !== "memory") {
  console.error(`apps/web/.dev.vars has CHAIN_MODE=${chainMode ?? "(unset)"}. The demo needs CHAIN_MODE=memory so no chain or funds are touched.`);
  process.exit(1);
}
if (fresh) {
  rmSync(`${root}apps/web/.wrangler/state`, { recursive: true, force: true });
  console.log("Cleared the local database.");
}

const keysFile = `${root}apps/solver/.specialist-keys.json`;
if (!existsSync(keysFile)) spawnSync("node", ["apps/solver/scripts/create-specialist-keys.mjs"], { cwd: root, stdio: "inherit" });

// Vite listens on both 127.0.0.1 and ::1, so a port counts as free only if both are.
function canListen(port, host) {
  return new Promise((resolve) => {
    const server = createServer().once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}
async function freePort(first) {
  for (let port = first; port < first + 50; port++) {
    if ((await canListen(port, "127.0.0.1")) && (await canListen(port, "::1"))) return port;
  }
  throw new Error(`No free port between ${first} and ${first + 49}.`);
}
const port = await freePort(Number(process.env.PORT ?? 5173));
const api = `http://localhost:${port}`;

const colors = [36, 35, 33, 32, 34];
const children = [];
function start(label, command, args, env = {}) {
  const color = colors[children.length % colors.length];
  const prefix = `\x1b[${color}m${label.padEnd(10)}\x1b[0m│ `;
  const child = spawn(command, args, { cwd: root, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const relay = (stream, out) => {
    let rest = "";
    stream.on("data", (chunk) => {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop();
      for (const line of lines) if (line.trim()) out.write(prefix + line + "\n");
    });
  };
  relay(child.stdout, process.stdout);
  relay(child.stderr, process.stderr);
  child.on("exit", (code) => {
    if (stopping) return;
    console.error(`${prefix}stopped (exit code ${code}), so the demo is stopping too.`);
    stop(1);
  });
  children.push(child);
  return child;
}

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
  }
  process.exit(code);
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
process.on("uncaughtException", (error) => {
  console.error(error);
  stop(1);
});
process.on("unhandledRejection", (error) => {
  console.error(error);
  stop(1);
});

async function waitForApi() {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      if ((await fetch(`${api}/api/config`)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  console.error(`The app did not answer at ${api} within two minutes.`);
  stop(1);
}

start("app", "pnpm", ["--filter", "@dito/web", "dev", "--port", String(port), "--strictPort"]);
await waitForApi();

// The same machine you run against production, with its key from apps/machine/.machine-key.
// Local mode adopts it, so off-chain bounties can be published once it has checked in.
start("machine", "pnpm", ["machine"], { API_URL: api, MACHINE_INTERVAL_MS: "5000" });
const machineStarted = Date.now();
for (let attempt = 0; attempt < 60; attempt++) {
  const { machine } = await (await fetch(`${api}/api/machine`)).json();
  if (machine.lastSeenAt && Date.parse(machine.lastSeenAt) >= machineStarted) break;
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const listing = await fetch(`${api}/api/bounties`);
if (!listing.ok) throw new Error(`GET /api/bounties answered ${listing.status}.`);
const { bounties } = await listing.json();
if (bounties.length) {
  console.log(`Found ${bounties.length} bounties already; skipping the seed. Run pnpm demo --fresh to start over.`);
} else {
  const seed = spawnSync("pnpm", ["--filter", "@dito/solver", "seed:local"], { cwd: root, env: { ...process.env, API_URL: api }, stdio: "inherit" });
  if (seed.status) console.error("Seeding failed; the app is still running.");
}

start("solvers", "pnpm", ["solver", "--loop"], { API_URL: api, SOLVER_KEYS_FILE: keysFile, SOLVER_INTERVAL_MS: "8000" });

console.log(`\n  Dito demo running at ${api}  (Ctrl+C stops everything)\n`);
