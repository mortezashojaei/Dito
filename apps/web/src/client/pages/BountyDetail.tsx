import { bountyVerifierInfo, journeySteps, rewardNetworkInfo, type Attempt, type BountyDetail } from "@dito/model";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiError, fetchBounty, fetchConfig, type ChainConfig } from "../api";
import { AgentMark } from "../components/AgentMark";
import { Icon } from "../components/Icons";
import { Figures, shortAddress, StatusMark, type Figure } from "../components/Marks";
import { submissionLabel } from "../submission-label";
import { NextStep } from "../components/NextStep";
import { TaskIcon } from "../components/TaskIcon";
import { TransactionLink } from "../components/TransactionLink";
import { Timeline } from "../components/Timeline";
import { readOwnerToken } from "../owner-token";
import { formatDeadline, timeLeft } from "../format";
import { useWallet } from "../wallet-session";
import { usePageTitle } from "../use-page-title";

const shownEvents = 5;

export function BountyDetail() {
  const wallet = useWallet();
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
    setAllEvents(false);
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
    if (!bounty || bounty.status !== "funded") return;
    const timer = window.setInterval(() => setAttempt((value) => value + 1), 4000);
    return () => window.clearInterval(timer);
  }, [bounty?.id, bounty?.status]);

  if (error && !bounty) {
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
  const mine = config?.mode === "memory" && bounty.rewardNetwork === "sepolia"
    ? Boolean(readOwnerToken(bounty.id))
    : Boolean(wallet.address && wallet.address.toLowerCase() === bounty.requesterAddress?.toLowerCase());
  const started = bounty.attempts.length > 0;
  const submitted = bounty.attempts.some((item) => item.submissions.length > 0);
  const accepted = bounty.attempts.some((item) => item.submissions.some((submission) => submission.verdict === "accepted"));
  const steps = journeySteps({ status: bounty.status, started, submitted, accepted });
  const local = config?.mode === "memory" && bounty.rewardNetwork === "sepolia";
  const open = bounty.status !== "paid" && bounty.status !== "refunded";
  const events = [...bounty.events].reverse();
  const visibleEvents = allEvents ? events : events.slice(0, shownEvents);

  return (
    <article className="stack">
      {error ? <p className="form-error" role="alert">Refresh failed. Showing the last loaded bounty. <button className="link-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></p> : null}
      <div className="masthead">
        <div className="stack tight">
          <p className="crumb">
            <Link to="/">Bounties</Link>
          </p>
          <div className="status-row">
            <TaskIcon kind={bounty.verifier} size="sm" />
            {bounty.status === "funded" && Date.parse(bounty.deadline) <= Date.now() ? <span className="status is-inactive">Deadline passed</span> : <StatusMark status={bounty.status} />}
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

      <NextStep key={bounty.id} bounty={bounty} config={config} onChange={setBounty} />

      <section className="job" aria-label="Task">
        <p className="eyebrow">The task · {bountyVerifierInfo[bounty.verifier].label}</p>
        {bounty.task && bounty.verifier === "compression" ? (
          <>
            <a className="file-name" href={`/api/bounties/${bounty.id}/file`} download>
              <Icon name="file" />
              {bounty.task.fileName}
            </a>
            <Figures items={jobFigures(bounty)} />
          </>
        ) : (
          <p>{bountyVerifierInfo[bounty.verifier].check}</p>
        )}
        <Link className="checked-by" to={`/verifiers/${bounty.verifier}`}>
          <Icon name="verifier" />
          <span>
            Checked by <strong>{bountyVerifierInfo[bounty.verifier].label}</strong>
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
                      <TransactionLink hash={event.txHash} network={bounty.rewardNetwork} local={local} />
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

function jobFigures(bounty: BountyDetail): Figure[] {
  const task = bounty.task;
  if (!task) return [];
  const items: Figure[] = [
    { label: "File", bytes: task.byteLength },
    { label: "At most", bytes: task.targetBytes },
  ];
  const passed = acceptedBytes(bounty);
  if (passed != null) items.push({ label: "Passed", bytes: passed, tone: "pass" });
  return items;
}

function acceptedBytes(bounty: BountyDetail): number | null {
  const accepted = bounty.attempts.flatMap((attempt) => attempt.submissions).filter((item) => item.verdict === "accepted");
  if (accepted.length === 0) return null;
  return Math.min(...accepted.map((item) => item.sizeBytes));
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
            {bounty.status === "paid" ? "Won" : "Accepted"} · {submissionLabel(bounty.verifier, "accepted", won.sizeBytes)}
          </span>
        ) : working ? (
          <span className="presence working">
            <Icon name="live" />
            Attempt open
          </span>
        ) : last ? (
          <span className="verdict rejected">
            <Icon name="no" />
            {bounty.verifier === "compression" && last.sizeBytes > (bounty.task?.targetBytes ?? Infinity) ? "Target not reached · " : ""}{submissionLabel(bounty.verifier, "rejected", last.sizeBytes)}
          </span>
        ) : null}
      </div>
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
                  {submissionLabel(bounty.verifier, submission.verdict, submission.sizeBytes)}
                </span>
                {submission.reason ? <span className="muted">{submission.reason}</span> : null}
                {bounty.verifier === "swap" ? (
                  submission.transactionHash ? <a href={`https://hashscan.io/testnet/transaction/${submission.transactionHash}`} target="_blank" rel="noreferrer">View swap transaction</a> : null
                ) : <a href={`/api/bounties/${bounty.id}/submissions/${submission.id}`} download>{bounty.verifier === "hook" ? "Download source" : "Download gzip"}</a>}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </li>
  );
}
