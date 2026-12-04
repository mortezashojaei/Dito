import { formatReward, rewardNetworkInfo, verifierKindInfo, type Bounty } from "@dito/model";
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
      <section className="card error-state stack" role="alert">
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
  const canEdit = Boolean(readEditToken(bounty.id));

  return (
    <article className="stack">
      <p className="banner">Unfunded draft. Nothing has been published or paid.</p>
      <div className="page-head">
        <div className="stack tight">
          <p className="chip">Unfunded</p>
          <h1>{bounty.title}</h1>
          <p className="reward">{formatReward(bounty.rewardAmount, bounty.rewardNetwork)}</p>
          <p className="muted">{rewardNetworkInfo[bounty.rewardNetwork].name}</p>
          <p>
            Deadline <time dateTime={bounty.deadline}>{formatDeadline(bounty.deadline)}</time>
          </p>
        </div>
        {canEdit ? (
          <Link className="button secondary" to={`/bounties/${bounty.id}/edit`}>
            Edit draft
          </Link>
        ) : (
          <p className="muted edit-note">This draft can be edited in the browser that created it.</p>
        )}
      </div>

      <section className="card stack">
        <div>
          <h2>Requirements</h2>
          <p className="prose">{bounty.requirements}</p>
        </div>
        <div>
          <h2>Inputs</h2>
          <p className="prose">{bounty.inputs}</p>
        </div>
        <div>
          <h2>Acceptance criteria</h2>
          <p className="prose">{bounty.acceptanceCriteria}</p>
        </div>
      </section>

      <section className="card stack">
        <div>
          <h2>Verifier</h2>
          <p className="muted">{verifier.label}</p>
          <p className="verifier-name">{bounty.verifier.name}</p>
          <p className="prose">{bounty.verifier.details}</p>
        </div>
        <p className="trust">{verifier.trust}</p>
      </section>

      <Timeline />
      <p>
        <Link to="/">Back to bounties</Link>
      </p>
    </article>
  );
}
