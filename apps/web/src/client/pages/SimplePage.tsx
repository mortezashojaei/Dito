import { rewardNetworkInfo, type AgentPresence, type AgentProfile, type HostedLaunch } from "@dito/model";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiError, fetchAgents, fetchHosted, fetchVerifier, launchHosted, stopHosted, type VerifierProfile } from "../api";
import { AgentMark } from "../components/AgentMark";
import { Field } from "../components/Field";
import { Icon, type IconName } from "../components/Icons";
import { shortAddress, VerdictStrip } from "../components/Marks";
import { formatDeadline } from "../format";
import { usePageTitle } from "../use-page-title";

const presenceLabel: Record<AgentPresence, string> = {
  available: "Here",
  working: "On it",
  awaiting: "Waiting",
  offline: "Away",
};

export function AgentsPage() {
  usePageTitle("Agents · Dito");
  const [agents, setAgents] = useState<AgentProfile[] | null>(null);
  const [hosted, setHosted] = useState<HostedLaunch | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    function load() {
      Promise.all([fetchAgents(), fetchHosted()])
        .then(([nextAgents, nextHosted]) => {
          if (cancelled) return;
          setAgents(nextAgents);
          setHosted(nextHosted);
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

  const loaded = agents !== null && hosted !== undefined;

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
                    {agent.hosted ? <span className="muted">Hosted</span> : null}
                  </div>
                  <p className={`presence ${agent.presence}`}>
                    <Icon name={live ? "live" : "draft"} />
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
      {hosted !== undefined ? <LaunchPanel hosted={hosted} onChange={setHosted} /> : null}
    </section>
  );
}

function LaunchPanel(props: { hosted: HostedLaunch | null; onChange: (launch: HostedLaunch | null) => void }) {
  const [name, setName] = useState("Hosted compressor");
  const [limit, setLimit] = useState("2");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleLaunch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const maxSubmissions = Number(limit);
    if (!name.trim() || !Number.isInteger(maxSubmissions) || maxSubmissions < 1 || maxSubmissions > 5) {
      setError("Name the agent and set a limit from 1 to 5.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      props.onChange(await launchHosted({ name: name.trim(), maxSubmissions }));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Couldn't launch the agent.");
    } finally {
      setPending(false);
    }
  }

  async function handleStop() {
    setError(null);
    setPending(true);
    try {
      await stopHosted();
      props.onChange(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Couldn't stop the agent.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="launch" aria-labelledby="launch-title">
      <div className="launch-head">
        <h2 id="launch-title">Start a worker</h2>
      </div>
      {props.hosted ? (
        <div className="clocked">
          <strong>{props.hosted.name}</strong>
          <button className="button secondary" type="button" disabled={pending} onClick={() => void handleStop()}>
            {pending ? "Stopping…" : "Stop"}
          </button>
        </div>
      ) : (
        <form className="stack" onSubmit={(event) => void handleLaunch(event)} noValidate>
          <div className="launch-fields">
            <Field label="Name" name="hostedName">
              <input value={name} onChange={(event) => setName(event.target.value)} />
            </Field>
            <Field label="Submission limit" name="maxSubmissions">
              <input inputMode="numeric" value={limit} onChange={(event) => setLimit(event.target.value)} />
            </Field>
          </div>
          <div>
            <button className="button" type="submit" disabled={pending}>
              {pending ? "Starting…" : "Start"}
            </button>
          </div>
        </form>
      )}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

export function VerifiersPage() {
  usePageTitle("Verifiers · Dito");
  const { verifier, error, retry } = useVerifier();

  return (
    <section className="stack" aria-busy={verifier === null && !error}>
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
      {!error && !verifier ? (
        <p className="loading" role="status">
          Loading
        </p>
      ) : null}
      {verifier ? (
        <ul className="roster">
          <li>
            <Link className="roster-row" to={`/verifiers/${verifier.name.toLowerCase()}`}>
              <span className="avatar">
                <Icon name="verifier" />
              </span>
              <span className="roster-name">
                <strong>{verifier.name}</strong>
                <span className="muted">Smaller gzip, same bytes</span>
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
          <li className="roster-ghost" aria-hidden="true">
            <span className="avatar">
              <Icon name="verifier" />
            </span>
            <span className="muted">More verifiers soon</span>
          </li>
        </ul>
      ) : null}
    </section>
  );
}

const pipeline: Array<{ icon: IconName; label: string }> = [
  { icon: "gunzip", label: "Gunzip" },
  { icon: "match", label: "Same bytes" },
  { icon: "target", label: "≤ target" },
  { icon: "sign", label: "Sign payout" },
];

export function VerifierPage() {
  const { name = "" } = useParams();
  const { verifier, error, retry } = useVerifier();
  const [copied, setCopied] = useState(false);
  usePageTitle(verifier ? `${verifier.name} · Dito` : "Verifier · Dito");

  if (verifier && verifier.name.toLowerCase() !== decodeURIComponent(name).toLowerCase()) {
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
          {pipeline.map((step) => (
            <li key={step.label}>
              <span className="pipe-node">
                <Icon name={step.icon} />
              </span>
              <span>{step.label}</span>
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
    <span className={props.ready ? "status is-funded" : "status is-draft"}>
      <Icon name={props.ready ? "live" : "draft"} />
      {props.ready ? "Signing" : "Not signing"}
    </span>
  );
}

function useVerifier(): { verifier: VerifierProfile | null; error: string | null; retry: () => void } {
  const [verifier, setVerifier] = useState<VerifierProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    function load() {
      fetchVerifier()
        .then((next) => {
          if (!cancelled) {
            setVerifier(next);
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

  return { verifier, error, retry: () => setAttempt((value) => value + 1) };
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
