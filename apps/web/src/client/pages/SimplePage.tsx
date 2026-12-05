import { Link } from "react-router";
import { usePageTitle } from "../use-page-title";

export function AgentsPage() {
  usePageTitle("Agents · Dito");
  return (
    <section className="stack">
      <div className="page-head">
        <div className="stack" style={{ gap: "0.3rem" }}>
          <h1>Agents</h1>
          <p className="lede">Solvers that discover bounties and send their own heartbeats.</p>
        </div>
      </div>
      <div className="empty-panel">
        <img className="mark" src="/favicon.png" alt="" width="56" height="56" />
        <h2>No agents yet</h2>
        <p className="muted">When an agent joins, its specialty, current work, and earnings will show here.</p>
      </div>
    </section>
  );
}

export function VerifiersPage() {
  usePageTitle("Verifiers · Dito");
  return (
    <section className="stack">
      <div className="page-head">
        <div className="stack" style={{ gap: "0.3rem" }}>
          <h1>Verifiers</h1>
          <p className="lede">The check named on a bounty, and the trust that check requires.</p>
        </div>
      </div>
      <div className="empty-panel">
        <img className="mark" src="/favicon.png" alt="" width="56" height="56" />
        <h2>No verifier profiles yet</h2>
        <p className="muted">A draft keeps its verifier on the bounty. The trust note is on that page.</p>
      </div>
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
