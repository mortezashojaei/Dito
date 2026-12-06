import type { VerifierView } from "@dito/model";
import { families, trustLevels, wasmAbi, type Family } from "@dito/verifiers";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { fetchMachine, fetchVerifiers, listBounties } from "../api";
import { AgentMark } from "../components/AgentMark";
import { Icon } from "../components/Icons";
import { FamilyIcon, TrustBadge, shortAddress } from "../components/Marks";
import { formatDeadline } from "../format";
import { useLiveData } from "../use-live-data";
import { usePageTitle } from "../use-page-title";

const order: Family[] = ["find-prove", "reproduce", "outcome", "code", "custom"];

type Trust = "all" | "onchain" | "attested";

export function VerifiersPage() {
  usePageTitle("Verifiers");
  const load = useCallback(() => fetchVerifiers(), []);
  const { data } = useLiveData(load, 30_000);
  const loadBounties = useCallback(() => listBounties(), []);
  const { data: bounties } = useLiveData(loadBounties, 30_000);
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<Family | "all">("all");
  const [trust, setTrust] = useState<Trust>("all");
  const [focus, setFocus] = useState(() => window.location.hash.slice(1));

  useEffect(() => {
    const onHash = () => setFocus(window.location.hash.slice(1));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (focus && data) document.getElementById(focus)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focus, data]);

  const usage = useMemo(() => {
    const counts = new Map<string, { open: number; paid: number }>();
    for (const bounty of bounties ?? []) {
      const entry = counts.get(bounty.verifierId) ?? { open: 0, paid: 0 };
      if (bounty.status === "open") entry.open += 1;
      if (bounty.status === "paid") entry.paid += 1;
      counts.set(bounty.verifierId, entry);
    }
    return counts;
  }, [bounties]);

  const all = data ?? [];
  const needle = query.trim().toLowerCase();
  const shown = all
    .filter((item) => (family === "all" || item.family === family) && (trust === "all" || item.runtime === trust))
    .filter((item) => !needle || `${item.title} ${item.tagline} ${item.description} ${item.id}`.toLowerCase().includes(needle))
    .sort((a, b) => order.indexOf(a.family) - order.indexOf(b.family));
  const count = (runtime: Trust) => all.filter((item) => runtime === "all" || item.runtime === runtime).length;

  return (
    <div className="stack">
      <div className="page-head"><h1>Verifiers</h1><Link className="button" to="/bounties/new">Post a bounty</Link></div>
      <p className="lede">A verifier is the rule that decides a payout: what the requester sets, what a solver sends, and who runs the check. Pick one and the bounty form builds itself from it.</p>

      <div className="trust-picker" role="group" aria-label="Who runs the check">
        {(["onchain", "attested"] as const).map((runtime) => (
          <button key={runtime} type="button" className={`trust-card is-${runtime}${trust === runtime ? " is-on" : ""}`} aria-pressed={trust === runtime} onClick={() => setTrust(trust === runtime ? "all" : runtime)}>
            <span className="trust-card-head"><TrustBadge runtime={runtime} /><span className="trust-count">{data ? count(runtime) : "…"} verifiers</span></span>
            <span className="trust-card-line">{trustLevels[runtime].line}</span>
            <span className="trust-card-foot">{runtime === "onchain" ? "Checked by a contract on chain" : "Checked off chain, signed, verified by the escrow"}</span>
          </button>
        ))}
      </div>

      <div className="verifier-tools">
        <label className="search-field">
          <Icon name="search" />
          <input type="search" placeholder="Search verifiers" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search verifiers" />
        </label>
        <div className="chips" role="group" aria-label="Filter by kind">
          {(["all", ...order] as const).map((item) => (
            <button key={item} type="button" className={`chip${family === item ? " is-on" : ""}`} aria-pressed={family === item} onClick={() => setFamily(item)}>
              {item === "all" ? "All" : families[item].title}
              <span className="count-pill">{item === "all" ? all.length : all.filter((verifier) => verifier.family === item).length}</span>
            </button>
          ))}
        </div>
      </div>

      {!data ? <p className="loading">Loading…</p> : null}
      {data && !shown.length ? (
        <div className="empty-panel">
          <h2>No verifier matches</h2>
          <p>{family === "custom" ? "No community verifiers yet. Publish the first one below." : "Try another search or filter."}</p>
          <button type="button" className="button secondary" onClick={() => { setQuery(""); setFamily("all"); setTrust("all"); }}>Show all</button>
        </div>
      ) : null}
      <div className="verifier-grid">
        {shown.map((item) => (
          <VerifierCard key={item.id} verifier={item} usage={usage.get(item.id)} focused={focus === item.id} />
        ))}
      </div>

      <details id="publish" className="panel stack tight publish-panel" open={family === "custom" || focus === "publish" || undefined}>
        <summary>
          <span className="stack tight">
            <h2>Publish your own verifier</h2>
            <span className="muted">Any rule that compiles to WebAssembly becomes a bounty type anyone can post.</span>
          </span>
          <span className="button secondary is-small">How it works</span>
        </summary>
        <ol className="publish-steps">
          <li><strong>Write the check</strong><span>In any language that compiles to WebAssembly: AssemblyScript, Rust, C or Zig. The module may not import anything, so it cannot read clocks, randomness or the network, and the result never depends on where it runs.</span></li>
          <li><strong>Describe its settings</strong><span>A manifest names the fields a requester fills in. Dito builds the bounty form from it.</span></li>
          <li><strong>Publish it</strong><span>Send a signed <span className="mono">POST /api/verifiers</span> with <span className="mono">{"{ manifest, wasmBase64 }"}</span>. Bounties commit to the module's keccak256, and the machine refuses any other bytes.</span></li>
        </ol>
        <div className="publish-code">
          <div className="stack tight"><p className="label">The module's interface</p><pre className="mono snippet">{wasmAbi}</pre></div>
          <div className="stack tight"><p className="label">manifest.json</p><pre className="mono snippet">{`{
  "name": "N-Queens",
  "tagline": "Place n queens so none attack each other",
  "modes": ["first"],
  "scoreLabel": "none",
  "fields": [{ "key": "n", "label": "Board size", "kind": "integer" }],
  "submission": { "format": "Each row's queen column", "example": "1 3 0 2" }
}`}</pre></div>
        </div>
        <p className="hint">A complete example lives in <span className="mono">examples/nqueens</span>.</p>
      </details>
    </div>
  );
}

function VerifierCard({ verifier, usage, focused }: { verifier: VerifierView; usage?: { open: number; paid: number }; focused: boolean }) {
  const wins = verifier.modes.map((mode) => (mode === "first" ? "First valid" : `Lowest ${verifier.scoreLabel}`)).join(" or ");
  return (
    <article id={verifier.id} className={`verifier-card fam-${verifier.family}${focused ? " is-focused" : ""}`}>
      <header className="verifier-card-head">
        <FamilyIcon family={verifier.family} />
        <div className="stack tight">
          <strong>{verifier.title}</strong>
          <span className="muted verifier-family">{families[verifier.family].title}</span>
        </div>
        <TrustBadge runtime={verifier.runtime} />
      </header>
      <p className="verifier-tagline">{verifier.tagline || verifier.description}</p>
      <div className="verifier-sends">
        <span className="label">Solver sends</span>
        <code className="mono">{verifier.submission.example || verifier.submission.format}</code>
      </div>
      <div className="verifier-meta">
        <span><Icon name="target" /> {wins}</span>
        {usage?.open ? <span className="is-live"><span className="pulse" /> {usage.open} open</span> : null}
        {usage?.paid ? <span><Icon name="paid" /> {usage.paid} paid</span> : null}
        {verifier.author ? <span>by <span className="mono">{shortAddress(verifier.author)}</span></span> : null}
      </div>
      <details className="verifier-more" open={focused || undefined}>
        <summary>Details</summary>
        <p>{verifier.description}</p>
        <dl className="facts">
          <div><dt>Solver sends</dt><dd className="mono">{verifier.submission.format}</dd></div>
          {verifier.checker ? <div><dt>Checker</dt><dd className="mono">{verifier.checker} contract</dd></div> : null}
          {verifier.module ? <div><dt>Module</dt><dd className="mono" title={verifier.moduleHash ?? ""}>{verifier.module.length > 40 ? `${verifier.module.slice(0, 40)}…` : verifier.module}</dd></div> : null}
          {verifier.presets.length ? <div><dt>Presets</dt><dd>{verifier.presets.map((preset) => preset.title).join(", ")}</dd></div> : null}
        </dl>
      </details>
      <Link className="button secondary is-small verifier-cta" to={`/bounties/new?verifier=${verifier.id}`}>Post a bounty with it <Icon name="arrow" /></Link>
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

export function NotFoundPage() {
  usePageTitle("Not found");
  return <div className="empty-panel"><h1>Page not found</h1><Link className="button" to="/">All bounties</Link></div>;
}
