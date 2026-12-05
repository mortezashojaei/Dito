import { compressionTrust, compressionVerifier } from "@dito/model";
import { Hono } from "hono";
import { createAgentRoutes } from "./agents";
import { createBountyRoutes } from "./bounties";
import type { Env } from "./env";
import { checkStats, recentChecks } from "./records";
import { publicConfig, readChain, readHedera } from "./settlement";

export function createApp(): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();

  app.use("*", async (c, next) => {
    await next();
    c.header("x-content-type-options", "nosniff");
    c.header("referrer-policy", "strict-origin-when-cross-origin");
    if (c.req.path.startsWith("/api/")) c.header("cache-control", "no-store");
  });

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.get("/api/config", (c) => c.json(publicConfig(c.env)));
  app.get("/api/verifier", async (c) => {
    const chain = readChain(c.env);
    const hedera = readHedera(c.env);
    const trust = hedera.verifierAddress
      ? `${compressionTrust(chain.verifierAddress)} On Hedera testnet the same check signs as ${hedera.verifierAddress}.`
      : compressionTrust(chain.verifierAddress);
    return c.json({
      verifier: {
        name: compressionVerifier.name,
        kind: "deterministic",
        address: chain.verifierAddress,
        checks: ["Decompress gzip", "Match the uploaded file", "Stay under the target size"],
        trust,
        ready: chain.ready,
        activity: await recentChecks(c.env.DB),
        stats: await checkStats(c.env.DB),
      },
    });
  });
  app.route("/api/bounties", createBountyRoutes());
  app.route("/api/agents", createAgentRoutes());
  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: "Something went wrong" }, 500);
  });

  return app;
}

export const app = createApp();
