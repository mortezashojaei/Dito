import { rewardNetworkInfo, verifierKindInfo, type Bounty } from "@dito/model";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiError, fetchBounty } from "../api";
import { Timeline } from "../components/Timeline";
import { readEditToken } from "../edit-token";
import { formatDeadline } from "../format";
import { usePageTitle } from "../use-page-title";

export function BountyDetail() {
  const { id = "" } = useParams();
  const [bounty, setBounty] = useState<Bounty | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  usePageTitle(bounty ? `${bounty.title} · Dito` : "Bounty · Dito");

  useEffect(() => {
    let cancelled = false;
    setBounty(null);
    setError(null);
    fetchBounty(id)
      .then((next) => {
        if (!cancelled) setBounty(next);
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

  function handleRetry() {
    setAttempt((value) => value + 1);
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
          <button className="button secondary" type="button" onClick={handleRetry}>
            Try again
          </button>
        )}
      </section>
    );
  }

  if (!bounty) return <p className="muted">Loading bounty…</p>;

  const verifier = verifierKindInfo[bounty.verifier.kind];
  const network = rewardNetworkInfo[bounty.rewardNetwork];
  const canEdit = Boolean(readEditToken(bounty.id));

  return (
    <article className="stack">
      <div className="masthead">
        <div className="stack" style={{ gap: "0.35rem" }}>
          <p className="crumb">
            <Link to="/">Bounties</Link>
          </p>
          <p className="eyebrow">Unfunded draft</p>
          <h1>{bounty.title}</h1>
          <p className="muted">Nothing has been published or paid.</p>
        </div>
        {canEdit ? (
          <Link className="button secondary" to={`/bounties/${bounty.id}/edit`}>
            Edit draft
          </Link>
        ) : (
          <p className="muted" style={{ maxWidth: "16rem" }}>
            This draft can be edited in the browser that created it.
          </p>
        )}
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

      <div className="detail-grid">
        <section className="brief">
          <article>
            <h2>Requirements</h2>
            <p className="prose">{bounty.requirements}</p>
          </article>
          <article>
            <h2>Inputs</h2>
            <p className="prose">{bounty.inputs}</p>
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
          <p className="callout">{verifier.trust}</p>
        </aside>
      </div>

      <Timeline />
    </article>
  );
}
