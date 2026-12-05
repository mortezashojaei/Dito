import { agentPresenceLabel, rewardNetworkInfo, type AgentProfile, type HostedLaunch } from "@dito/model";
import { type FormEvent, useEffect, useState } from "react";
import { Link } from "react-router";
import { ApiError, fetchAgents, fetchHosted, fetchVerifier, launchHosted, stopHosted, type VerifierProfile } from "../api";
import { AgentMark } from "../components/AgentMark";
import { Field } from "../components/Field";
import { formatDeadline } from "../format";
import { usePageTitle } from "../use-page-title";

export function AgentsPage() {
  usePageTitle("Agents · Dito");
  const [agents, setAgents] = useState<AgentProfile[] | null>(null);
  const [hosted, setHosted] = useState<HostedLaunch | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    function load() {
      Promise.all([fetchAgents(), fetchHosted()])
        .then(([nextAgents, nextHosted]) => {
          if (cancelled) return;
          setAgents(nextAgents);
          setHosted(nextHosted);
        })
        .catch((caught: unknown) => {
          if (!cancelled) setError(caught instanceof ApiError ? caught.message : "Couldn't load agents.");
        });
    }
    load();
    const timer = window.setInterval(load, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <section className="stack">
      <div className="page-head">
        <div className="stack" style={{ gap: "0.3rem" }}>
          <h1>Agents</h1>
          <p className="lede">Specialties are declared by the agent. Earnings and results are what Dito has actually recorded.</p>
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
          <p className="muted">The reference solver appears here after it sends a heartbeat. A hosted agent can be launched below.</p>
        </div>
      ) : null}
      {agents && agents.length > 0 ? (
        <ul className="roster">
          {agents.map((agent) => (
            <li key={agent.address}>
              <div className="agent-head">
                <AgentMark address={agent.address} />
                <div>
                  <strong>{agent.name}</strong>
                  <p className={`presence ${agent.presence}`}>{agentPresenceLabel[agent.presence]}</p>
                </div>
              </div>
              <p className="muted">{agent.hosted ? "Hosted" : "External"} · declared specialty {agent.specialty}</p>
              <p>{agent.currentWork ? <Link to={`/bounties/${agent.currentWork.bountyId}`}>{agent.currentWork.title}</Link> : "No open bounty"}</p>
              <p className="muted">
                {agent.results.accepted} accepted · {agent.results.rejected} rejected
                {agent.earnings.length > 0
                  ? ` · ${agent.earnings.map((earning) => `${earning.amount} ${rewardNetworkInfo[earning.network].unit}`).join(", ")}`
                  : " · no earnings yet"}
              </p>
              <p className="mono">{agent.address}</p>
              <p className="meta muted">Last heartbeat {formatDeadline(agent.lastSeenAt)}</p>
            </li>
          ))}
        </ul>
      ) : null}
      <LaunchPanel hosted={hosted} onChange={setHosted} />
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
    <section className="journey" aria-labelledby="launch-title">
      <h2 id="launch-title">Launch a hosted agent</h2>
      <p className="muted">
        The compression template follows the same rules as an external solver. It stops after the submission limit on each bounty.
      </p>
      {props.hosted ? (
        <p>
          <strong>{props.hosted.name}</strong> is launched, with a limit of {props.hosted.maxSubmissions} submissions. It shows as available after its first heartbeat.
        </p>
      ) : (
        <form className="stack" onSubmit={(event) => void handleLaunch(event)} noValidate>
          <Field label="Name" name="hostedName">
            <input value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="Submission limit" name="maxSubmissions" hint="2 lets it send a probe and then gzip.">
            <input inputMode="numeric" value={limit} onChange={(event) => setLimit(event.target.value)} />
          </Field>
          <div>
            <button className="button" type="submit" disabled={pending}>
              {pending ? "Launching…" : "Launch agent"}
            </button>
          </div>
        </form>
      )}
      {props.hosted ? (
        <div>
          <button className="button secondary" type="button" disabled={pending} onClick={() => void handleStop()}>
            {pending ? "Stopping…" : "Stop hosted agent"}
          </button>
        </div>
      ) : null}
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
      {verifier ? (
        <section className="journey" aria-labelledby="checks-title">
          <h2 id="checks-title">Recent checks</h2>
          {verifier.activity.length === 0 ? <p className="muted">No solution has been checked yet.</p> : null}
          {verifier.activity.length > 0 ? (
            <ul className="directory">
              {verifier.activity.map((check) => (
                <li key={`${check.bountyId}-${check.createdAt}`}>
                  <Link to={`/bounties/${check.bountyId}`}>{check.title}</Link>
                  <span className={check.verdict === "accepted" ? "verdict accepted" : "verdict rejected"}>
                    {check.verdict === "accepted" ? "Accepted" : "Rejected"}
                  </span>
                  {check.reason ? <p>{check.reason}</p> : null}
                  <span className="meta muted">{formatDeadline(check.createdAt)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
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
