import { bountyStatusInfo, compressionTrust, journeySteps, rewardNetworkInfo, verifierKindInfo, type BountyDetail } from "@dito/model";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiError, confirmRefund, fetchBounty, fetchConfig, refundLocally, type ChainConfig } from "../api";
import { PublishPanel } from "../components/PublishPanel";
import { Timeline } from "../components/Timeline";
import { readEditToken } from "../edit-token";
import { formatDeadline } from "../format";
import { usePageTitle } from "../use-page-title";
import { refundWithWallet, walletError } from "../wallet";

export function BountyDetail() {
  const { id = "" } = useParams();
  const [bounty, setBounty] = useState<BountyDetail | null>(null);
  const [config, setConfig] = useState<ChainConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refunding, setRefunding] = useState(false);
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

  async function handleRefund() {
    if (!bounty || !config?.escrowAddress) return;
    setRefundError(null);
    setRefunding(true);
    try {
      if (config.mode === "memory") {
        const token = readEditToken(bounty.id);
        if (!token) {
          setRefundError("This local bounty can be refunded from the browser that created it.");
          return;
        }
        setBounty(await refundLocally(bounty.id, token));
        return;
      }
      const txHash = await refundWithWallet({ escrow: config.escrowAddress, bountyId: bounty.id });
      setBounty(await confirmRefund(bounty.id, txHash));
    } catch (caught) {
      setRefundError(caught instanceof ApiError ? caught.message : walletError(caught));
    } finally {
      setRefunding(false);
    }
  }

  if (error) {
    return (
      <section className="error-state" role="alert">
        <h1>Bounty</h1>
        <p>{error}</p>
        {error === "This bounty doesn't exist." ? (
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

  if (!bounty) return <p className="muted">Loading bounty…</p>;

  const verifier = verifierKindInfo[bounty.verifier.kind];
  const network = rewardNetworkInfo[bounty.rewardNetwork];
  const status = bountyStatusInfo[bounty.status];
  const canEdit = bounty.status === "draft" && Boolean(readEditToken(bounty.id));
  const started = bounty.attempts.length > 0;
  const submitted = bounty.attempts.some((item) => item.submissions.length > 0);
  const accepted = bounty.attempts.some((item) => item.submissions.some((submission) => submission.verdict === "accepted"));
  const steps = journeySteps({ status: bounty.status, started, submitted, accepted });
  const local = config?.mode === "memory" && bounty.status !== "draft" && bounty.status !== "published";
  const note = local ? `${status.note} This record is on the local chain, not Sepolia.` : status.note;
  const deadlinePassed = Date.parse(bounty.deadline) <= Date.now();
  const trust = bounty.compression ? compressionTrust(bounty.verifierAddress) : verifier.trust;

  return (
    <article className="stack">
      <div className="masthead">
        <div className="stack" style={{ gap: "0.35rem" }}>
          <p className="crumb">
            <Link to="/">Bounties</Link>
          </p>
          <p className={bounty.status === "paid" ? "eyebrow is-paid" : "eyebrow"}>{status.label}</p>
          <h1>{bounty.title}</h1>
          <p className="muted">{note}</p>
        </div>
        {canEdit ? (
          <Link className="button secondary" to={`/bounties/${bounty.id}/edit`}>
            Edit draft
          </Link>
        ) : null}
      </div>

      <dl className="facts">
        <div>
          <dt>Reward</dt>
          <dd>
            {bounty.rewardAmount} {network.unit}
          </dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd>{network.name}</dd>
        </div>
        <div>
          <dt>Deadline</dt>
          <dd>
            <time dateTime={bounty.deadline}>{formatDeadline(bounty.deadline)}</time>
          </dd>
        </div>
      </dl>

      <PublishPanel bounty={bounty} config={config} onChange={setBounty} />

      {bounty.status === "funded" && deadlinePassed ? (
        <section className="journey">
          <h2>Refund</h2>
          <p className="muted">The deadline has passed and nothing has been paid. The funding wallet can take the reward back.</p>
          {refundError ? (
            <p className="form-error" role="alert">
              {refundError}
            </p>
          ) : null}
          <button className="button secondary" type="button" disabled={refunding} onClick={() => void handleRefund()}>
            {refunding ? "Refunding…" : config?.mode === "memory" ? "Refund on the local chain" : "Refund with wallet"}
          </button>
        </section>
      ) : null}

      <Timeline steps={steps} note={note} />

      {bounty.events.length > 0 ? (
        <section className="journey" aria-labelledby="activity-title">
          <h2 id="activity-title">Activity</h2>
          <ol className="directory">
            {bounty.events.map((event) => (
              <li key={event.id}>
                <span>{event.summary}</span>
                <span className="meta muted">
                  <time dateTime={event.createdAt}>{formatDeadline(event.createdAt)}</time>
                  {event.txHash ? (
                    <>
                      {" · "}
                      <TxHash hash={event.txHash} mode={config?.mode ?? "sepolia"} />
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {bounty.status !== "draft" ? (
        <section className="journey" aria-labelledby="attempts-title">
          <h2 id="attempts-title">Attempts</h2>
          {bounty.attempts.length === 0 ? <p className="muted">No agent has started.</p> : null}
          <ul className="directory">
            {bounty.attempts.map((item) => (
              <li key={item.id}>
                <strong>{item.agentName}</strong>
                <span className="mono">{item.agentAddress}</span>
                {item.submissions.length === 0 ? <p className="muted">No submission yet.</p> : null}
                <ul className="submissions">
                  {item.submissions.map((submission) => (
                    <li key={submission.id}>
                      <span className={submission.verdict === "accepted" ? "verdict accepted" : "verdict rejected"}>
                        {submission.verdict === "accepted" ? "Accepted" : "Rejected"}
                      </span>
                      <span className="muted"> {submission.sizeBytes} bytes</span>
                      {submission.reason ? <p>{submission.reason}</p> : null}
                      <p>
                        <a href={`/api/bounties/${bounty.id}/submissions/${submission.id}`}>Submission file</a>
                        <span className="mono"> {submission.artifactHash}</span>
                      </p>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="detail-grid">
        <section className="brief">
          <article>
            <h2>Requirements</h2>
            <p className="prose">{bounty.requirements}</p>
          </article>
          <article>
            <h2>Inputs</h2>
            <p className="prose">{bounty.compression?.text ?? bounty.inputs}</p>
          </article>
          <article>
            <h2>Acceptance criteria</h2>
            <p className="prose">{bounty.acceptanceCriteria}</p>
          </article>
        </section>

        <aside className="side-card">
          <div>
            <h2>Verifier</h2>
            <p className="muted">{verifier.label}</p>
            <p className="verifier-name">{bounty.verifier.name}</p>
          </div>
          <p className="prose">{bounty.verifier.details}</p>
          {bounty.verifierAddress ? <p className="mono">{bounty.verifierAddress}</p> : null}
          <p className="callout">{trust}</p>
        </aside>
      </div>
    </article>
  );
}

function TxHash(props: { hash: string; mode: "memory" | "sepolia" }) {
  const short = `${props.hash.slice(0, 10)}…${props.hash.slice(-6)}`;
  if (props.mode === "sepolia") {
    return (
      <a className="mono" href={`https://sepolia.etherscan.io/tx/${props.hash}`}>
        {short}
      </a>
    );
  }
  return <span className="mono">{short}</span>;
}
