import { formatReward, rewardNetworkInfo, type Bounty } from "@dito/model";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ApiError, listBounties } from "../api";
import { formatDeadline } from "../format";
import { usePageTitle } from "../use-page-title";

export function BountyList() {
  usePageTitle("Bounties · Dito");
  const [bounties, setBounties] = useState<Bounty[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listBounties()
      .then((next) => {
        if (!cancelled) setBounties(next);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof ApiError ? caught.message : "Couldn't load bounties.");
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  function handleRetry() {
    setError(null);
    setBounties(null);
    setAttempt((value) => value + 1);
  }

  return (
    <section className="stack">
      <div className="page-head">
        <div>
          <h1>Bounties</h1>
          <p className="muted">Drafts stay unfunded until a later step. Anyone can read them.</p>
        </div>
        <Link className="button" to="/bounties/new">
          New bounty
        </Link>
      </div>

      {error ? (
        <div className="card error-state" role="alert">
          <p>{error}</p>
          <button className="button secondary" type="button" onClick={handleRetry}>
            Try again
          </button>
        </div>
      ) : null}

      {!error && bounties === null ? <p className="muted">Loading bounties…</p> : null}

      {bounties && bounties.length === 0 ? (
        <div className="empty card">
          <p>No bounties yet.</p>
          <p className="muted">Create a draft. Funding comes later.</p>
          <Link className="button" to="/bounties/new">
            Create a bounty
          </Link>
        </div>
      ) : null}

      {bounties && bounties.length > 0 ? (
        <ul className="bounty-list">
          {bounties.map((bounty) => (
            <li key={bounty.id}>
              <Link className="bounty-link" to={`/bounties/${bounty.id}`}>
                <span className="chip">Unfunded</span>
                <strong>{bounty.title}</strong>
                <span className="reward">{formatReward(bounty.rewardAmount, bounty.rewardNetwork)}</span>
                <span className="muted">
                  <time dateTime={bounty.deadline}>{formatDeadline(bounty.deadline)}</time>
                  {" · "}
                  {rewardNetworkInfo[bounty.rewardNetwork].name}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
