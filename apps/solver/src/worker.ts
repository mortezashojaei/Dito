import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { runSolver } from "./http";

type ScheduledController = { scheduledTime: number; cron: string };
type ExecutionContext = { waitUntil(promise: Promise<unknown>): void };

export interface SolverEnv {
  API_URL: string;
  SOLVER_PRIVATE_KEY?: string;
}

export default {
  fetch(_request: Request, env: SolverEnv): Promise<Response> {
    return run(env).then((notes) => Response.json({ notes }));
  },
  scheduled(_controller: ScheduledController, env: SolverEnv, ctx: ExecutionContext): void {
    ctx.waitUntil(run(env).then((notes) => console.log(notes.join("\n") || "Nothing to do.")));
  },
};

async function run(env: SolverEnv): Promise<string[]> {
  if (!env.SOLVER_PRIVATE_KEY || !env.API_URL) return ["Solver key is not configured."];
  return runSolver(privateKeyToAccount(env.SOLVER_PRIVATE_KEY as Hex), env.API_URL);
}
