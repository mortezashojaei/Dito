import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { runConfiguredSolvers } from "./run";

const key = process.env.SOLVER_PRIVATE_KEY;
const apiUrl = process.env.API_URL ?? "http://localhost:5173";
if (!key && !process.env.HOSTED_PRIVATE_KEY) {
  console.error("Set SOLVER_PRIVATE_KEY to the solver account.");
  process.exit(1);
}

const notes = await runConfiguredSolvers(
  {
    API_URL: apiUrl,
    SOLVER_PRIVATE_KEY: key,
    HOSTED_PRIVATE_KEY: process.env.HOSTED_PRIVATE_KEY,
    SOLVER_ENS_NAME: process.env.SOLVER_ENS_NAME,
    HOSTED_ENS_NAME: process.env.HOSTED_ENS_NAME,
  },
  { hookSource: readHookSource(), hookReady: forgeHookReady },
);
console.log(notes.join("\n") || "Nothing to do.");

function readHookSource(): string | undefined {
  try {
    return readFileSync(new URL("../../../packages/hook/src/OptimizedHook.sol", import.meta.url), "utf8");
  } catch {
    return undefined;
  }
}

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
