import { runConfiguredSolvers, specialistIds, type SolverEnv } from "./run";
import { workersAi, type AiBinding } from "./strategies/ai";

type ScheduledController = { scheduledTime: number; cron: string };
type ExecutionContext = { waitUntil(promise: Promise<unknown>): void };
type Env = Record<string, unknown> & { SELF?: { fetch(input: string): Promise<Response> }; AI?: AiBinding; AI_MODEL?: string };

const solverEnv = (env: Env) => env as unknown as SolverEnv;

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const only = new URL(request.url).searchParams.get("only") ?? undefined;
    return runConfiguredSolvers(solverEnv(env), only, workersAi({ binding: env.AI, model: env.AI_MODEL }))
      .then((notes) => Response.json({ notes }))
      .catch((error: unknown) => Response.json({ error: error instanceof Error ? error.message : "Solver failed" }, { status: 500 }));
  },
  /** Each specialist runs in its own invocation, so one busy agent cannot use up the others' subrequest budget. */
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    const self = env.SELF;
    if (!self) {
      ctx.waitUntil(runConfiguredSolvers(solverEnv(env), undefined, workersAi({ binding: env.AI, model: env.AI_MODEL })).then((notes) => console.log(notes.join("\n") || "Nothing to do.")));
      return;
    }
    for (const id of specialistIds()) {
      ctx.waitUntil(self.fetch(`https://solver/?only=${id}`).then((response) => response.text()).then((text) => console.log(`${id}: ${text}`)).catch((error) => console.log(`${id}: ${error}`)));
    }
  },
};
