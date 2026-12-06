import { runConfiguredSolvers, specialistIds, type SolverEnv } from "./run";
import { workersAi, type AiBinding } from "./strategies/ai";

type ScheduledController = { scheduledTime: number; cron: string };
type MessageBatch = { messages: Array<{ body: unknown }> };
type ExecutionContext = { waitUntil(promise: Promise<unknown>): void };
type Env = Record<string, unknown> & { SELF?: { fetch(input: string): Promise<Response> }; AI?: AiBinding; AI_MODEL?: string };

const solverEnv = (env: Env) => env as unknown as SolverEnv;

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const only = url.searchParams.get("only") ?? undefined;
    const bounties = url.searchParams.get("bounty")?.split(",").filter(Boolean);
    return runConfiguredSolvers(solverEnv(env), only, workersAi({ binding: env.AI, model: env.AI_MODEL }), bounties)
      .then((notes) => Response.json({ notes }))
      .catch((error: unknown) => Response.json({ error: error instanceof Error ? error.message : "Solver failed" }, { status: 500 }));
  },
  /** The web app's wake-ups. A consumer may run for 15 minutes, so a slow model call is not cut off as it would be under a fetch. */
  async queue(batch: MessageBatch, env: Env): Promise<void> {
    const ids = [...new Set(batch.messages.map((message) => (message.body as { bountyId?: unknown })?.bountyId).filter((id): id is string => typeof id === "string" && /^[\w-]{1,64}$/.test(id)))];
    const self = env.SELF;
    if (!ids.length || !self) return;
    await Promise.all(
      specialistIds().map((id) =>
        self.fetch(`https://solver/?only=${id}&bounty=${ids.join(",")}`).then((response) => response.text()).then((text) => console.log(`wake ${id}: ${text}`)).catch((error) => console.log(`wake ${id}: ${error}`)),
      ),
    );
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
