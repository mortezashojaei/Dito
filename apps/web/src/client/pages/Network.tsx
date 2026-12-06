import type { VerifierView } from "@dito/model";
import { families, trustLevels, wasmAbi, type Family } from "@dito/verifiers";
import { useCallback } from "react";
import { Link } from "react-router";
import { fetchAgents, fetchMachine, fetchVerifiers } from "../api";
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
        <p>Write the check in any language that compiles to WebAssembly, such as AssemblyScript, Rust, C or Zig. The module may not import anything, so it cannot read clocks, randomness or the network, and the result never depends on where it runs.</p>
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
        <p>Send a signed <span className="mono">POST /api/verifiers</span> with <span className="mono">{"{ manifest, wasmBase64 }"}</span>. The bounty spec commits to the module's keccak256, and the verification machine refuses to run any other bytes. A complete example lives in <span className="mono">examples/nqueens</span>.</p>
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

export function MachinePage() {
  usePageTitle("Verification machine");
  const loadMachine = useCallback(() => fetchMachine(), []);
  const loadVerifiers = useCallback(() => fetchVerifiers(), []);
  const { data: machine } = useLiveData(loadMachine, 10_000);
  const { data: verifiers } = useLiveData(loadVerifiers, 60_000);
  const runs = (verifiers ?? []).filter((item) => item.runtime === "attested");
  return (
    <div className="stack">
      <div className="page-head"><h1>Dito verification machine</h1></div>
      <p className="lede">Some checks are too heavy for a contract: compiling a Lean proof, decompressing a corpus, running bytecode in an EVM, or a community WASM verifier. The Dito verification machine runs them and signs the verdict with one key. The escrow holds the reward and checks that signature on chain; the machine never holds funds.</p>
      {!machine ? <p className="loading">Loading…</p> : null}
      {machine && !machine.address ? <div className="empty-panel"><h2>No machine configured</h2><p>Set <span className="mono">MACHINE_ADDRESS</span> on the app.</p></div> : null}
      {machine?.address ? (
        <div className="roster">
          <div className="roster-row">
            <AgentMark address={machine.address} />
            <div className="stack tight">
              <strong>Dito verification machine</strong>
              <span className="muted"><span className={`dot ${machine.online ? "is-on" : ""}`} /> {machine.online ? "Online" : machine.lastSeenAt ? `Last seen ${formatDeadline(machine.lastSeenAt)}` : "Not seen yet"}</span>
              <span className="mono muted">{machine.address}</span>
            </div>
            <div className="roster-nums"><strong>{machine.verdicts}</strong><span className="muted">verdicts</span></div>
          </div>
        </div>
      ) : null}
      {runs.length ? (
        <section className="panel stack tight">
          <h2>What it checks</h2>
          <ul className="steps-list">
            {runs.map((item) => <li key={item.id}><strong>{item.title}</strong> <span className="mono muted">{item.module}</span></li>)}
          </ul>
          <p className="hint">Everything else (routes, SAT, colouring, factoring, breaking an invariant) is checked by contracts on chain and needs no machine.</p>
        </section>
      ) : null}
      <section className="panel stack tight">
        <h2>Run it</h2>
        <p>The machine is one command on any computer with Node 22. It keeps its key in <span className="mono">apps/machine/.machine-key</span>. Lean bounties also need <span className="mono">lean</span> on the path.</p>
        <pre className="mono snippet">{`API_URL=${location.origin} pnpm machine`}</pre>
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
