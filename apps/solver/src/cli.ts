import { runConfiguredSolvers } from "./run";

const key = process.env.SOLVER_PRIVATE_KEY;
const apiUrl = process.env.API_URL ?? "http://localhost:5173";
if (!key && !process.env.HOSTED_PRIVATE_KEY) {
  console.error("Set SOLVER_PRIVATE_KEY to the solver account.");
  process.exit(1);
}

const notes = await runConfiguredSolvers({
  API_URL: apiUrl,
  SOLVER_PRIVATE_KEY: key,
  HOSTED_PRIVATE_KEY: process.env.HOSTED_PRIVATE_KEY,
});
console.log(notes.join("\n") || "Nothing to do.");
