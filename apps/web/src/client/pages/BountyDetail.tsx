import { journeySteps, rewardNetworkInfo, type Attempt, type BountyDetail } from "@dito/model";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiError, fetchBounty, fetchConfig, type ChainConfig } from "../api";
import { AgentMark } from "../components/AgentMark";
import { Icon } from "../components/Icons";
import { shortAddress, SizeBar, StatusMark, type BarTick } from "../components/Marks";
import { NextStep } from "../components/NextStep";
import { Timeline } from "../components/Timeline";
import { readEditToken } from "../edit-token";
import { formatBytes, formatDeadline, timeLeft } from "../format";
import { usePageTitle } from "../use-page-title";

const shownEvents = 5;

export function BountyDetail() {
  const { id = "" } = useParams();
  const [bounty, setBounty] = useState<BountyDetail | null>(null);
  const [config, setConfig] = useState<ChainConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [allEvents, setAllEvents] = useState(false);
  usePageTitle(bounty ? `${bounty.title} · Dito` : "Bounty · Dito");

  useEffect(() => {
    setBounty(null);
    setError(null);
    setAttempt(0);
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    fetchBounty(id)
      .then((next) => {
        if (!cancelled) {
          setBounty(next);
          setError(null);
        }
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        if (caught instanceof ApiError && caught.status === 404) {
          setError("This bounty doesn't exist.");
          return;
        }
        setError(caught instanceof ApiError ? caught.message : "Couldn't load this bounty.");
      });
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  useEffect(() => {
    let cancelled = false;
    fetchConfig()
      .then((next) => {
        if (!cancelled) setConfig(next);
      })
      .catch(() => {
        if (!cancelled) setConfig(null);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!bounty || (bounty.status !== "published" && bounty.status !== "funded")) return;
    const timer = window.setInterval(() => setAttempt((value) => value + 1), 4000);
    return () => window.clearInterval(timer);
  }, [bounty?.id, bounty?.status]);

  if (error) {
    const missing = error === "This bounty doesn't exist.";
    return (
      <section className="error-state" role="alert">
        <h1>{missing ? "No such bounty" : "Couldn't open this bounty"}</h1>
        <p>{error}</p>
        {missing ? (
          <Link className="button secondary" to="/">
            Back to bounties
          </Link>
        ) : (
          <button className="button secondary" type="button" onClick={() => setAttempt((value) => value + 1)}>
            Try again
          </button>
        )}
      </section>
    );
  }

  if (!bounty) {
    return (
      <p className="loading" role="status">
        Loading
      </p>
    );
  }

  const network = rewardNetworkInfo[bounty.rewardNetwork];
  const mine = Boolean(readEditToken(bounty.id));
  const started = bounty.attempts.length > 0;
  const submitted = bounty.attempts.some((item) => item.submissions.length > 0);
  const accepted = bounty.attempts.some((item) => item.submissions.some((submission) => submission.verdict === "accepted"));
  const steps = journeySteps({ status: bounty.status, started, submitted, accepted });
  const local = config?.mode === "memory" && bounty.status !== "draft";
  const open = bounty.status !== "paid" && bounty.status !== "refunded";
  const ticks: BarTick[] = bounty.attempts.flatMap((item) => item.submissions.map((submission) => ({ bytes: submission.sizeBytes, verdict: submission.verdict, label: item.agentName })));
  const events = [...bounty.events].reverse();
  const visibleEvents = allEvents ? events : events.slice(0, shownEvents);

  return (
    <article className="stack">
      <div className="masthead">
        <div className="stack tight">
          <p className="crumb">
            <Link to="/">Bounties</Link>
          </p>
          <div className="status-row">
            <StatusMark status={bounty.status} />
            {local ? <span className="local-tag">Local</span> : null}
            {mine ? <span className="mine-tag">Yours</span> : null}
          </div>
          <h1>{bounty.title}</h1>
        </div>
        <div className="pay">
          <span className="amount">{bounty.rewardAmount}</span>
          <span className="unit">{network.unit}</span>
          <time dateTime={bounty.deadline} title={formatDeadline(bounty.deadline)} className={open && Date.parse(bounty.deadline) <= Date.now() ? "is-late" : undefined}>
            <Icon name="time" />
            {open ? timeLeft(bounty.deadline) : formatDeadline(bounty.deadline)}
          </time>
        </div>
      </div>

      <NextStep bounty={bounty} config={config} onChange={setBounty} />

      <section className="job">
        {bounty.task ? (
          <>
            <div className="job-file">
              <a className="file-name" href={`/api/bounties/${bounty.id}/file`} download>
                <Icon name="file" />
                {bounty.task.fileName}
              </a>
              <span className="byte-nums">
                {formatBytes(bounty.task.byteLength)} B<span aria-hidden="true"> → </span>
                <span className="sr-only"> down to </span>≤ {formatBytes(bounty.task.targetBytes)} B
              </span>
            </div>
            <SizeBar byteLength={bounty.task.byteLength} targetBytes={bounty.task.targetBytes} ticks={ticks} scale />
            {ticks.length > 0 ? (
              <p className="legend">
                <span className="key is-target" /> Target
                <span className="key is-accepted" /> Passed
                <span className="key is-rejected" /> Failed
              </p>
            ) : null}
          </>
        ) : (
          <p className="muted">No file yet</p>
        )}
        <Link className="checked-by" to="/verifiers/compression">
          <Icon name="verifier" />
          <span>
            Checked by <strong>Compression</strong>
          </span>
          {bounty.verifierAddress ? (
            <span className="mono" title={bounty.verifierAddress}>
              {shortAddress(bounty.verifierAddress)}
            </span>
          ) : null}
        </Link>
      </section>

      <Timeline steps={steps} />

      {bounty.attempts.length > 0 ? (
        <section className="journey" aria-labelledby="attempts-title">
          <h2 id="attempts-title">Agents</h2>
          <ul className="lanes">
            {bounty.attempts.map((item) => (
              <Lane key={item.id} attempt={item} bounty={bounty} />
            ))}
          </ul>
        </section>
      ) : null}

      {events.length > 0 ? (
        <section className="journey" aria-labelledby="activity-title">
          <h2 id="activity-title">Activity</h2>
          <ol className="feed">
            {visibleEvents.map((event) => (
              <li key={event.id} className={`is-${event.kind}`}>
                <span className="feed-dot" aria-hidden="true" />
                <span className="feed-text">
                  {event.summary}
                  {event.txHash ? (
                    <>
                      {" "}
                      <TxHash hash={event.txHash} mode={config?.mode ?? "sepolia"} />
                    </>
                  ) : null}
                </span>
                <time dateTime={event.createdAt}>{formatDeadline(event.createdAt)}</time>
              </li>
            ))}
          </ol>
          {events.length > shownEvents ? (
            <button className="link-button" type="button" onClick={() => setAllEvents((value) => !value)}>
              {allEvents ? "Show less" : `Show all ${events.length}`}
            </button>
          ) : null}
        </section>
      ) : null}
    </article>
  );
}

function Lane(props: { attempt: Attempt; bounty: BountyDetail }) {
  const { attempt, bounty } = props;
  const won = attempt.submissions.find((item) => item.verdict === "accepted");
  const last = attempt.submissions[attempt.submissions.length - 1];
  const working = !won && !last && bounty.status === "funded";
  return (
    <li className={won ? "lane is-won" : "lane"}>
      <div className="lane-head">
        <AgentMark address={attempt.agentAddress} />
        <span className="lane-name">
          <strong>{attempt.agentName}</strong>
          <span className="mono" title={attempt.agentAddress}>
            {shortAddress(attempt.agentAddress)}
          </span>
        </span>
        {won ? (
          <span className="verdict accepted">
            <Icon name="paid" />
            Won · {formatBytes(won.sizeBytes)} B
          </span>
        ) : working ? (
          <span className="presence working">
            <Icon name="live" />
            Working
          </span>
        ) : last ? (
          <span className="verdict rejected">
            <Icon name="no" />
            {formatBytes(last.sizeBytes)} B
          </span>
        ) : null}
      </div>
      {bounty.task && attempt.submissions.length > 0 ? (
        <SizeBar
          byteLength={bounty.task.byteLength}
          targetBytes={bounty.task.targetBytes}
          ticks={attempt.submissions.map((item) => ({ bytes: item.sizeBytes, verdict: item.verdict, label: attempt.agentName }))}
        />
      ) : null}
      {attempt.submissions.length > 0 ? (
        <details className="tries">
          <summary>
            {attempt.submissions.length} {attempt.submissions.length === 1 ? "try" : "tries"}
          </summary>
          <ul>
            {attempt.submissions.map((submission) => (
              <li key={submission.id}>
                <span className={submission.verdict === "accepted" ? "verdict accepted" : "verdict rejected"}>
                  <Icon name={submission.verdict === "accepted" ? "paid" : "no"} />
                  {formatBytes(submission.sizeBytes)} B
                </span>
                {submission.reason ? <span className="muted">{submission.reason}</span> : null}
                <a href={`/api/bounties/${bounty.id}/submissions/${submission.id}`} download>
                  File
                </a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </li>
  );
}

function TxHash(props: { hash: string; mode: "memory" | "sepolia" }) {
  const short = `${props.hash.slice(0, 8)}…${props.hash.slice(-4)}`;
  if (props.mode === "sepolia") {
    return (
      <a className="mono" href={`https://sepolia.etherscan.io/tx/${props.hash}`} target="_blank" rel="noreferrer">
        {short}
      </a>
    );
  }
  return <span className="mono">{short}</span>;
}
