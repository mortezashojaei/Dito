import { readFileSync } from "node:fs";
import { runConfiguredSolvers } from "./run";
import { workersAi } from "./strategies/ai";

const keys = process.env.SOLVER_KEYS_FILE ? (JSON.parse(readFileSync(process.env.SOLVER_KEYS_FILE, "utf8")) as Record<string, string>) : {};
const env: Record<string, string | undefined> = { ...keys, ...process.env, API_URL: process.env.API_URL ?? "http://localhost:5173" };
const loop = process.argv.includes("--loop");
// Workers AI over its REST API, so the AI agents also run from a laptop. Without these, they sit out.
const ask = workersAi({ accountId: env.CLOUDFLARE_ACCOUNT_ID, apiToken: env.CLOUDFLARE_API_TOKEN, model: env.AI_MODEL });

do {
  const notes = await runConfiguredSolvers(env, undefined, ask);
  console.log(notes.filter((note) => !note.includes("not configured")).join("\n") || "Nothing to do.");
  if (loop) await new Promise((resolve) => setTimeout(resolve, Number(process.env.SOLVER_INTERVAL_MS ?? 20_000)));
} while (loop);
