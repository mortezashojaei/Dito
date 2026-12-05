import { optimizedHookSource } from "@dito/verifier";
import { runConfiguredSolvers, type SolverEnv } from "./run";

type ScheduledController = { scheduledTime: number; cron: string };
type ExecutionContext = { waitUntil(promise: Promise<unknown>): void };

export type { SolverEnv };

export default {
  fetch(_request: Request, env: SolverEnv): Promise<Response> {
    return runConfiguredSolvers(env, { hookSource: optimizedHookSource })
      .then((notes) => Response.json({ notes }))
      .catch((error: unknown) => Response.json({ error: error instanceof Error ? error.message : "Solver failed" }, { status: 500 }));
  },
  scheduled(_controller: ScheduledController, env: SolverEnv, ctx: ExecutionContext): void {
    ctx.waitUntil(runConfiguredSolvers(env, { hookSource: optimizedHookSource }).then((notes) => console.log(notes.join("\n") || "Nothing to do.")));
  },
};
