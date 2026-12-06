import { runConfiguredSolvers, specialistIds, type SolverEnv } from "./run";

type ScheduledController = { scheduledTime: number; cron: string };
type ExecutionContext = { waitUntil(promise: Promise<unknown>): void };
type Env = SolverEnv & { SELF?: { fetch(input: string): Promise<Response> } };

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const only = new URL(request.url).searchParams.get("only") ?? undefined;
    return runConfiguredSolvers(env, only)
      .then((notes) => Response.json({ notes }))
      .catch((error: unknown) => Response.json({ error: error instanceof Error ? error.message : "Solver failed" }, { status: 500 }));
  },
  /** Each specialist runs in its own invocation, so one busy agent cannot use up the others' subrequest budget. */
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    const self = env.SELF;
    if (!self) {
      ctx.waitUntil(runConfiguredSolvers(env).then((notes) => console.log(notes.join("\n") || "Nothing to do.")));
      return;
    }
    for (const id of specialistIds()) {
      ctx.waitUntil(self.fetch(`https://solver/?only=${id}`).then((response) => response.text()).then((text) => console.log(`${id}: ${text}`)).catch((error) => console.log(`${id}: ${error}`)));
    }
  },
};
