import { Hono } from "hono";
import { createBountyRoutes } from "./bounties";
import type { Env } from "./env";

export function createApp(): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();

  app.use("*", async (c, next) => {
    await next();
    c.header("x-content-type-options", "nosniff");
    c.header("referrer-policy", "strict-origin-when-cross-origin");
    if (c.req.path.startsWith("/api/")) c.header("cache-control", "no-store");
  });

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.route("/api/bounties", createBountyRoutes());
  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: "Something went wrong" }, 500);
  });

  return app;
}

export const app = createApp();
