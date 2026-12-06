import { Hono } from "hono";
import { createAgentRoutes } from "./agents";
import { createAttestorRoutes } from "./attestors";
import { createBlobRoutes, createBountyRoutes, submissionProof } from "./bounties";
import { publicConfig } from "./chains";
import type { Env } from "./env";
import { createVerifierRoutes } from "./verifiers";

export function createApp(): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();

  app.use("*", async (c, next) => {
    await next();
    c.header("x-content-type-options", "nosniff");
    c.header("referrer-policy", "strict-origin-when-cross-origin");
    if (c.req.path.startsWith("/api/") && !c.res.headers.has("cache-control")) c.header("cache-control", "no-store");
  });

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.get("/api/config", (c) => c.json(publicConfig(c.env)));
  app.route("/api/verifiers", createVerifierRoutes());
  app.route("/api/bounties", createBountyRoutes());
  app.route("/api/blobs", createBlobRoutes());
  app.route("/api/attestors", createAttestorRoutes());
  app.route("/api/agents", createAgentRoutes());
  app.get("/api/submissions/:id/proof", submissionProof);
  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: "Something went wrong" }, 500);
  });
  return app;
}

export const app = createApp();
