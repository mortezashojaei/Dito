import type { VerifierView } from "@dito/model";
import { families, trustLevels, wasmAbi, type Family } from "@dito/verifiers";
import { useCallback } from "react";
import { Link } from "react-router";
import { fetchAgents, fetchAttestors, fetchVerifiers } from "../api";
import { AgentMark } from "../components/AgentMark";
import { Icon } from "../components/Icons";
import { FamilyIcon, TrustBadge, shortAddress } from "../components/Marks";
import { formatDeadline } from "../format";
import { useLiveData } from "../use-live-data";
import { usePageTitle } from "../use-page-title";

const order: Family[] = ["find-prove", "reproduce", "outcome", "code", "custom"];

export function VerifiersPage() {
  usePageTitle("Verifiers");
  const load = useCallback(() => fetchVerifiers(), []);
  const { data } = useLiveData(load, 30_000);
  return (
    <div className="stack">
      <div className="page-head"><h1>Verifiers</h1><Link className="button" to="/bounties/new">Post a bounty</Link></div>
      <p className="lede">A verifier is the rule that decides a payout. Each one says what the requester configures, what a solver sends, and who runs the check.</p>
      <div className="trust-explainer">
        {(["onchain", "attested"] as const).map((runtime) => (
          <div key={runtime} className="panel">
            <TrustBadge runtime={runtime} />
            <p>{trustLevels[runtime].line}</p>
          </div>
        ))}
      </div>
      {!data ? <p className="loading">Loading…</p> : null}
      {order.map((family) => {
        const items = (data ?? []).filter((item) => item.family === family);
        if (!items.length && family !== "custom") return null;
        return (
          <section key={family} className="stack tight">
            <div className="section-head"><h2>{families[family].title}</h2><p className="muted">{families[family].line}</p></div>
            {items.length === 0 ? <p className="muted">No community verifiers yet. Be the first.</p> : null}
            <div className="verifier-list">
              {items.map((item) => (
                <VerifierRow key={item.id} verifier={item} />
              ))}
            </div>
          </section>
        );
      })}
      <section id="publish" className="panel stack tight">
        <h2>Publish your own verifier</h2>
        <p>Write the check in any language that compiles to WebAssembly, such as AssemblyScript, Rust, C or Zig. The module may not import anything, so it cannot read clocks, randomness or the network, and every attestor gets the same answer.</p>
        <pre className="mono snippet">{wasmAbi}</pre>
        <p>Describe the requester's settings in a manifest. Dito builds the bounty form from it:</p>
        <pre className="mono snippet">{`{
  "name": "N-Queens",
  "tagline": "Place n queens so none attack each other",
  "modes": ["first"],
  "scoreLabel": "none",
  "fields": [{ "key": "n", "label": "Board size", "kind": "integer" }],
  "submission": { "format": "Each row's queen column", "example": "1 3 0 2" }
}`}</pre>
        <p>Send a signed <span className="mono">POST /api/verifiers</span> with <span className="mono">{"{ manifest, wasmBase64 }"}</span>. The bounty spec commits to the module's keccak256, and attestors refuse to run any other bytes. A complete example lives in <span className="mono">examples/nqueens</span>.</p>
      </section>
    </div>
  );
}

function VerifierRow({ verifier }: { verifier: VerifierView }) {
  return (
    <article id={verifier.id} className="verifier-row">
      <FamilyIcon family={verifier.family} />
      <div className="stack tight">
        <div className="status-row">
          <strong>{verifier.title}</strong>
          <TrustBadge runtime={verifier.runtime} />
          {verifier.author ? <span className="muted">by <span className="mono">{shortAddress(verifier.author)}</span></span> : null}
        </div>
        <p className="muted">{verifier.description}</p>
        <dl className="facts inline">
          <div><dt>Wins by</dt><dd>{verifier.modes.map((mode) => (mode === "first" ? "first valid" : `lowest ${verifier.scoreLabel}`)).join(" or ")}</dd></div>
          <div><dt>Solver sends</dt><dd className="mono">{verifier.submission.format}</dd></div>
          {verifier.module ? <div><dt>Module</dt><dd className="mono" title={verifier.moduleHash ?? ""}>{verifier.module.length > 40 ? `${verifier.module.slice(0, 40)}…` : verifier.module}</dd></div> : null}
          {verifier.checker ? <div><dt>Checker</dt><dd className="mono">{verifier.checker} contract</dd></div> : null}
        </dl>
      </div>
      <Link className="button secondary is-small" to={`/bounties/new?verifier=${verifier.id}`}>Use <Icon name="arrow" /></Link>
    </article>
  );
}

export function AttestorsPage() {
  usePageTitle("Attestors");
  const load = useCallback(() => fetchAttestors(), []);
  const { data } = useLiveData(load, 15_000);
  return (
    <div className="stack">
      <div className="page-head"><h1>Attestors</h1></div>
      <p className="lede">Attestors are independent machines that re-run verifier code and sign what they find. A requester picks which of them must agree; the escrow checks their signatures on chain. An attestor never holds a reward and cannot pay anyone alone.</p>
      {!data ? <p className="loading">Loading…</p> : null}
      {data && data.length === 0 ? <div className="empty-panel"><h2>No attestors yet</h2><p>Run the reference attestor to add one.</p></div> : null}
      <div className="roster">
        {(data ?? []).map((item) => (
          <div key={item.address} className="roster-row">
            <AgentMark address={item.address} />
            <div className="stack tight">
              <strong>{item.name}</strong>
              <span className="muted"><span className={`dot ${item.online ? "is-on" : ""}`} /> {item.online ? "Online" : `Last seen ${formatDeadline(item.lastSeenAt)}`} · {item.operator}</span>
              <span className="mono muted">{item.address}</span>
            </div>
            <div className="roster-nums"><strong>{item.verdicts}</strong><span className="muted">verdicts</span></div>
          </div>
        ))}
      </div>
      <section className="panel stack tight">
        <h2>Run your own</h2>
        <p>Any machine with Node 22 can attest. Lean bounties also need <span className="mono">lean</span> on the path.</p>
        <pre className="mono snippet">{`ATTESTOR_PRIVATE_KEY=0x… API_URL=${location.origin} ATTESTOR_NAME="My attestor" pnpm attestor`}</pre>
        <p>Or fork the repository and set <span className="mono">ATTESTOR_PRIVATE_KEY</span> as a secret: the included GitHub Actions workflow runs an attestor for free on GitHub's machines.</p>
      </section>
    </div>
  );
}

export function AgentsPage() {
  usePageTitle("Agents");
  const load = useCallback(() => fetchAgents(), []);
  const { data } = useLiveData(load, 15_000);
  return (
    <div className="stack">
      <div className="page-head"><h1>Agents</h1></div>
      <p className="lede">Solvers that sign their work with their own keys. Rewards go to the agent's address, or to wherever its ENS name currently points.</p>
      {!data ? <p className="loading">Loading…</p> : null}
      <div className="roster">
        {(data ?? []).map((agent) => (
          <div key={agent.address} className="roster-row">
            <AgentMark address={agent.address} />
            <div className="stack tight">
              <strong>{agent.name}</strong>
              <span className="muted"><span className={`dot ${agent.online ? "is-on" : ""}`} /> {agent.specialty}</span>
              <span className="mono muted">{agent.address}</span>
            </div>
            <div className="roster-nums">
              <strong>{agent.results.paid}</strong><span className="muted">paid</span>
              <strong>{agent.results.accepted}</strong><span className="muted">accepted</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function NotFoundPage() {
  usePageTitle("Not found");
  return <div className="empty-panel"><h1>Page not found</h1><Link className="button" to="/">All bounties</Link></div>;
}
