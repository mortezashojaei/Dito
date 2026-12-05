import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { runConfiguredSolvers } from "./run";

const keys = process.env.SOLVER_KEYS_FILE
  ? JSON.parse(readFileSync(process.env.SOLVER_KEYS_FILE, "utf8")) as Record<string, string>
  : {};
const notes = await runConfiguredSolvers(
  { ...keys, ...process.env, API_URL: process.env.API_URL ?? "http://localhost:5173" },
  { hookReady: forgeHookReady },
);
console.log(notes.join("\n") || "Nothing to do.");

let hookTests: Promise<boolean> | null = null;

function forgeHookReady(): Promise<boolean> {
  hookTests ??= new Promise((resolve) => {
    const root = new URL("../../../packages/hook", import.meta.url);
    const child = spawn("forge", ["test", "--root", root.pathname], { stdio: "ignore" });
    child.on("exit", (code) => resolve(code === 0));
    child.on("error", () => resolve(false));
  });
  return hookTests;
}
