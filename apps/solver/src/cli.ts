import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { runSolver } from "./http";

const key = process.env.SOLVER_PRIVATE_KEY;
const apiUrl = process.env.API_URL ?? "http://localhost:5173";
if (!key) {
  console.error("Set SOLVER_PRIVATE_KEY to the solver account.");
  process.exit(1);
}

const notes = await runSolver(privateKeyToAccount(key as Hex), apiUrl);
console.log(notes.join("\n") || "Nothing to do.");
