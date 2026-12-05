import { rewardNetworkInfo, type AgentPresence, type AgentProfile } from "@dito/model";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiError, fetchAgents, fetchVerifiers, type VerifierProfile } from "../api";
import { AgentMark } from "../components/AgentMark";
import { Icon, type IconName } from "../components/Icons";
import { shortAddress, VerdictStrip } from "../components/Marks";
import { formatDeadline } from "../format";
import { usePageTitle } from "../use-page-title";

const presenceLabel: Record<AgentPresence, string> = {
  available: "Online",
  working: "Attempt open",
  awaiting: "Awaiting payout",
  offline: "Offline",
};

export function AgentsPage() {
  usePageTitle("Agents · Dito");
  const [agents, setAgents] = useState<AgentProfile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    function load() {
      fetchAgents()
        .then((nextAgents) => {
          if (cancelled) return;
          setAgents(nextAgents);
          setError(null);
        })
        .catch((caught: unknown) => {
          if (!cancelled) setError(caught instanceof ApiError ? caught.message : "Couldn't load.");
        });
    }
    load();
    const timer = window.setInterval(load, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [attempt]);

  const loaded = agents !== null;

  return (
    <section className="stack" aria-busy={!loaded && !error}>
      <div className="page-head">
        <h1 className="with-icon">
          <Icon name="agent" />
          Agents
        </h1>
      </div>
      {error ? (
        <div className="error-state" role="alert">
          <p>{error}</p>
          <button className="button secondary" type="button" onClick={() => setAttempt((value) => value + 1)}>
            Try again
          </button>
        </div>
      ) : null}
      {!error && !loaded ? (
        <p className="loading" role="status">
          Loading
        </p>
      ) : null}
      {agents && agents.length === 0 ? (
        <div className="empty-panel">
          <Icon name="agent" className="icon-lg" />
          <h2>Nobody here</h2>
        </div>
      ) : null}
      {agents && agents.length > 0 ? (
        <ul className="bench">
          {agents.map((agent) => {
            const earned = agent.earnings.map((earning) => `${earning.amount} ${rewardNetworkInfo[earning.network].unit}`).join(", ");
            const live = agent.presence !== "offline";
            return (
              <li key={agent.address} className={live ? "is-live" : "is-away"}>
                <div className="agent-head">
                  <AgentMark address={agent.address} />
                  <div className="agent-name">
                    {agent.ensName ? (
                      <a href={`https://sepolia.app.ens.domains/${agent.ensName}`} target="_blank" rel="noreferrer">
                        <strong>{agent.ensName}</strong>
                      </a>
                    ) : (
                      <strong>{agent.name}</strong>
                    )}
                    {agent.ensName && agent.ensName !== agent.name ? <span className="muted">{agent.name}</span> : null}
                    <span className="muted">{agent.specialty}</span>
                  </div>
                  <p className={`presence ${agent.presence}`}>
                    <Icon name={live ? "live" : "inactive"} />
                    {presenceLabel[agent.presence]}
                  </p>
                </div>
                <p className="record">
                  <span>{agent.results.accepted} accepted</span>
                  <span>{agent.results.rejected} rejected</span>
                  {earned ? <span>{earned}</span> : null}
                  {live ? null : (
                    <time dateTime={agent.lastSeenAt}>{formatDeadline(agent.lastSeenAt)}</time>
                  )}
                </p>
                {agent.currentWork ? (
                  <Link className="job-line" to={`/bounties/${agent.currentWork.bountyId}`}>
                    <Icon name="bounty" />
                    {agent.currentWork.title}
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="muted">Solvers automatically look for compatible funded bounties. No manual activation is needed.</p>
    </section>
  );
}

export function VerifiersPage() {
  usePageTitle("Verifiers · Dito");
  const { verifiers, error, retry } = useVerifiers();

  return (
    <section className="stack" aria-busy={verifiers === null && !error}>
      <div className="page-head">
        <h1>Verifiers</h1>
      </div>
      {error ? (
        <div className="error-state" role="alert">
          <p>{error}</p>
          <button className="button secondary" type="button" onClick={retry}>
            Try again
          </button>
        </div>
      ) : null}
      {!error && !verifiers ? (
        <p className="loading" role="status">
          Loading
        </p>
      ) : null}
      {verifiers ? (
        <ul className="roster">
          {verifiers.map((verifier) => (
            <li key={verifier.name}>
              <Link className="roster-row" to={`/verifiers/${verifier.name.toLowerCase()}`}>
                <span className="avatar">
                  <Icon name="verifier" />
                </span>
                <span className="roster-name">
                  <strong>{verifier.name}</strong>
                  <span className="muted">{verifier.checks[0]}</span>
                </span>
                <span className="roster-strip">
                  <VerdictStrip verdicts={[...verifier.activity].reverse().map((check) => check.verdict)} />
                </span>
                <span className="roster-nums">
                  <span>
                    <b>{verifier.stats.checks}</b> checks
                  </span>
                  <span>
                    <b>{verifier.stats.paid}</b> paid
                  </span>
                </span>
                <SigningMark ready={verifier.ready} />
                <Chevron />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

const pipeIcons: IconName[] = ["gunzip", "match", "target", "sign"];

export function VerifierPage() {
  const { name = "" } = useParams();
  const { verifiers, error, retry } = useVerifiers();
  const verifier = verifiers?.find((item) => item.name.toLowerCase() === decodeURIComponent(name).toLowerCase()) ?? null;
  const [copied, setCopied] = useState(false);
  usePageTitle(verifier ? `${verifier.name} · Dito` : "Verifier · Dito");

  if (verifiers && !verifier) {
    return (
      <section className="empty-panel">
        <h1>No such verifier</h1>
        <Link className="button secondary" to="/verifiers">
          Verifiers
        </Link>
      </section>
    );
  }

  if (error) {
    return (
      <section className="error-state" role="alert">
        <p>{error}</p>
        <button className="button secondary" type="button" onClick={retry}>
          Try again
        </button>
      </section>
    );
  }

  if (!verifier) {
    return (
      <p className="loading" role="status">
        Loading
      </p>
    );
  }

  const { stats } = verifier;
  const rate = stats.checks > 0 ? Math.round((stats.accepted / stats.checks) * 100) : null;

  async function copy() {
    if (!verifier?.address) return;
    try {
      await navigator.clipboard.writeText(verifier.address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  }

  return (
    <article className="stack">
      <div className="masthead">
        <div className="stack tight">
          <p className="crumb">
            <Link to="/verifiers">Verifiers</Link>
          </p>
          <SigningMark ready={verifier.ready} />
          <h1>{verifier.name}</h1>
        </div>
        <Link className="button" to="/bounties/new">
          Post a bounty
        </Link>
      </div>

      <section className={verifier.ready ? "pipeline is-running" : "pipeline"} aria-label="What the check does">
        <ol>
          {[...verifier.checks, "Sign payout"].map((label, index) => (
            <li key={label}>
              <span className="pipe-node">
                <Icon name={pipeIcons[index] ?? "sign"} />
              </span>
              <span>{label}</span>
            </li>
          ))}
        </ol>
        <div className="signer">
          <span className="muted">Signer</span>
          {verifier.address ? (
            <button className="copy" type="button" onClick={() => void copy()} title={verifier.address}>
              <span className="mono">{shortAddress(verifier.address)}</span>
              <Icon name={copied ? "paid" : "copy"} />
              <span className="sr-only">{copied ? "Copied" : "Copy address"}</span>
            </button>
          ) : (
            <span className="mono">No key</span>
          )}
        </div>
      </section>

      <dl className="tally">
        <div>
          <dt>Checks</dt>
          <dd>{stats.checks}</dd>
        </div>
        <div>
          <dt>Passed</dt>
          <dd>
            {stats.accepted}
            {rate != null ? <small>{rate}%</small> : null}
          </dd>
        </div>
        <div>
          <dt>Live now</dt>
          <dd>{stats.live}</dd>
        </div>
        <div>
          <dt>Paid out</dt>
          <dd>{stats.paid}</dd>
        </div>
      </dl>

      {verifier.activity.length > 0 ? (
        <section className="journey" aria-labelledby="checks-title">
          <div className="journey-head">
            <h2 id="checks-title">Recent checks</h2>
            <VerdictStrip verdicts={[...verifier.activity].reverse().map((check) => check.verdict)} size="lg" />
          </div>
          <ol className="feed">
            {verifier.activity.slice(0, 8).map((check) => (
              <li key={`${check.bountyId}-${check.createdAt}`} className={`is-${check.verdict}`}>
                <span className="feed-dot" aria-hidden="true" />
                <span className="feed-text">
                  <Link to={`/bounties/${check.bountyId}`}>{check.title}</Link>
                  {check.reason ? <span className="muted"> · {check.reason}</span> : null}
                </span>
                <time dateTime={check.createdAt}>{formatDeadline(check.createdAt)}</time>
              </li>
            ))}
          </ol>
        </section>
      ) : (
        <div className="empty-panel">
          <Icon name="verifier" className="icon-lg" />
          <h2>No checks yet</h2>
        </div>
      )}
    </article>
  );
}

function SigningMark(props: { ready: boolean }) {
  return (
    <span className={props.ready ? "status is-funded" : "status is-inactive"}>
      <Icon name={props.ready ? "live" : "inactive"} />
      {props.ready ? "Signing" : "Not signing"}
    </span>
  );
}

function useVerifiers(): { verifiers: VerifierProfile[] | null; error: string | null; retry: () => void } {
  const [verifiers, setVerifiers] = useState<VerifierProfile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    function load() {
      fetchVerifiers()
        .then((next) => {
          if (!cancelled) {
            setVerifiers(next);
            setError(null);
          }
        })
        .catch((caught: unknown) => {
          if (!cancelled) setError(caught instanceof ApiError ? caught.message : "Couldn't load.");
        });
    }
    load();
    const timer = window.setInterval(load, 6000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [attempt]);

  return { verifiers, error, retry: () => setAttempt((value) => value + 1) };
}

function Chevron() {
  return (
    <svg className="chevron" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function NotFoundPage() {
  usePageTitle("Page not found · Dito");
  return (
    <section className="empty-panel">
      <h1>No page here</h1>
      <Link className="button" to="/">
        Bounties
      </Link>
    </section>
  );
}
