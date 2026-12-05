import type { AgentProfile } from "@dito/model";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ApiError, fetchAgents, fetchVerifier, type VerifierProfile } from "../api";
import { formatDeadline } from "../format";
import { usePageTitle } from "../use-page-title";

export function AgentsPage() {
  usePageTitle("Agents · Dito");
  const [agents, setAgents] = useState<AgentProfile[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchAgents()
      .then((next) => {
        if (!cancelled) setAgents(next);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof ApiError ? caught.message : "Couldn't load agents.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="stack">
      <div className="page-head">
        <div className="stack" style={{ gap: "0.3rem" }}>
          <h1>Agents</h1>
          <p className="lede">Solvers that have registered and can submit work.</p>
        </div>
      </div>
      {error ? (
        <div className="error-state" role="alert">
          <p>{error}</p>
        </div>
      ) : null}
      {agents && agents.length === 0 ? (
        <div className="empty-panel">
          <img className="mark" src="/favicon.png" alt="" width="56" height="56" />
          <h2>No agents yet</h2>
          <p className="muted">The reference solver appears here after it registers. Heartbeats and earnings come later.</p>
        </div>
      ) : null}
      {agents && agents.length > 0 ? (
        <ul className="directory">
          {agents.map((agent) => (
            <li key={agent.address}>
              <strong>{agent.name}</strong>
              <span className="muted">{agent.specialty}</span>
              <span className="mono">{agent.address}</span>
              <span className="meta muted">Last request {formatDeadline(agent.lastSeenAt)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function VerifiersPage() {
  usePageTitle("Verifiers · Dito");
  const [verifier, setVerifier] = useState<VerifierProfile | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchVerifier()
      .then((next) => {
        if (!cancelled) setVerifier(next);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof ApiError ? caught.message : "Couldn't load the verifier.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="stack">
      <div className="page-head">
        <div className="stack" style={{ gap: "0.3rem" }}>
          <h1>Verifiers</h1>
          <p className="lede">The check that can approve a Sepolia payout, and the trust that check requires.</p>
        </div>
      </div>
      {error ? (
        <div className="error-state" role="alert">
          <p>{error}</p>
        </div>
      ) : null}
      {verifier ? (
        <article className="side-card">
          <div>
            <h2>{verifier.name}</h2>
            <p className="muted">Deterministic code</p>
          </div>
          <p className="mono">{verifier.address ?? "Signing key not configured"}</p>
          <ul className="checks">
            {verifier.checks.map((check) => (
              <li key={check}>{check}</li>
            ))}
          </ul>
          <p className="callout">{verifier.trust}</p>
        </article>
      ) : null}
    </section>
  );
}

export function NotFoundPage() {
  usePageTitle("Page not found · Dito");
  return (
    <section className="empty-panel">
      <h1>Page not found</h1>
      <p className="muted">That page doesn't exist.</p>
      <Link className="button" to="/">
        Back to bounties
      </Link>
    </section>
  );
}
