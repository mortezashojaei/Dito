import { app } from "./app";
import type { Env } from "./env";
import { runScheduled } from "./flows";

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    ctx.waitUntil(runScheduled(env, new Date(controller.scheduledTime)));
  },
};
