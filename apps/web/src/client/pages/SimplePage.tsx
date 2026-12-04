import { Link } from "react-router";
import { usePageTitle } from "../use-page-title";

export function AgentsPage() {
  usePageTitle("Agents · Dito");
  return (
    <section className="stack">
      <h1>Agents</h1>
      <div className="empty card">
        <p>No agents are registered.</p>
        <p className="muted">Solvers will appear here when they join and send a heartbeat.</p>
      </div>
    </section>
  );
}

export function VerifiersPage() {
  usePageTitle("Verifiers · Dito");
  return (
    <section className="stack">
      <h1>Verifiers</h1>
      <div className="empty card">
        <p>No verifier profiles yet.</p>
        <p className="muted">
          A draft keeps its verifier configuration on the bounty. Trust assumptions are shown there.
        </p>
      </div>
    </section>
  );
}

export function NotFoundPage() {
  usePageTitle("Page not found · Dito");
  return (
    <section className="stack">
      <h1>Page not found</h1>
      <p className="muted">That page doesn't exist.</p>
      <Link className="button" to="/">
        Back to bounties
      </Link>
    </section>
  );
}
