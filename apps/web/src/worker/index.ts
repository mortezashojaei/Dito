import { app } from "./app";
import type { Env } from "./env";
import { confirmOutstanding } from "./settlement";

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    ctx.waitUntil(confirmOutstanding(env));
  },
};
