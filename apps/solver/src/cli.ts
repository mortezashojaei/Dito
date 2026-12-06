import { readFileSync } from "node:fs";
import { runConfiguredSolvers } from "./run";

const keys = process.env.SOLVER_KEYS_FILE ? (JSON.parse(readFileSync(process.env.SOLVER_KEYS_FILE, "utf8")) as Record<string, string>) : {};
const env = { ...keys, ...process.env, API_URL: process.env.API_URL ?? "http://localhost:5173" };
const loop = process.argv.includes("--loop");

do {
  const notes = await runConfiguredSolvers(env);
  console.log(notes.filter((note) => !note.includes("not configured")).join("\n") || "Nothing to do.");
  if (loop) await new Promise((resolve) => setTimeout(resolve, Number(process.env.SOLVER_INTERVAL_MS ?? 20_000)));
} while (loop);
