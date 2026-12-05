import { bountyVerifierInfo, bountyVerifiers, verifierTrust, type BountyVerifier } from "@dito/model";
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
    const signer: Record<BountyVerifier, { address: string | null; ready: boolean }> = {
      compression: { address: chain.verifierAddress, ready: chain.ready },
      swap: { address: hedera.verifierAddress, ready: hedera.ready },
      hook: { address: chain.verifierAddress, ready: chain.ready },
    };
    const verifiers = await Promise.all(bountyVerifiers.map((kind) => verifierProfile(c.env.DB, kind, signer[kind])));
    return c.json({ verifier: verifiers[0], verifiers });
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

const verifierChecks: Record<BountyVerifier, string[]> = {
  compression: ["Decompress gzip", "Match the uploaded file", "Stay under the target size"],
  swap: ["Call SaucerSwap", "Swap at least 1 HBAR", "WHBAR for SAUCE"],
  hook: ["Keep the fee cap", "Stay under the storage reads", "Return a v4 fee override"],
};

async function verifierProfile(db: D1Database, kind: BountyVerifier, signer: { address: string | null; ready: boolean }) {
  const info = bountyVerifierInfo[kind];
  return {
    name: info.label,
    kind: "deterministic" as const,
    address: signer.address,
    checks: verifierChecks[kind],
    trust: verifierTrust(kind, signer.address),
    ready: signer.ready,
    activity: await recentChecks(db, kind),
    stats: await checkStats(db, kind),
  };
}

export const app = createApp();
