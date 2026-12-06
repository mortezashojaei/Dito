import type { Context } from "hono";
import type { Env } from "./env";

/**
 * Tells the solver fleet that a bounty changed, so agents answer in seconds instead of at their next cron run.
 * The queue's consumer is the solver Worker; without the binding (tests, local dev) agents keep to their cron.
 */
export function wakeAgents(c: Context<{ Bindings: Env }>, bountyId: string): void {
  const queue = c.env.WAKE;
  if (!queue) return;
  const sent = queue.send({ bountyId }).catch((error: unknown) => console.log(`wake ${bountyId}: ${error}`));
  try {
    c.executionCtx.waitUntil(sent);
  } catch {
    // No execution context outside a request: the send still runs.
  }
}
