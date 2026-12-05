import { bountyStatusInfo, rewardNetworkInfo, type Bounty } from "@dito/model";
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

  const countLabel = bounties === null ? "Loading bounties" : bounties.length === 1 ? "1 bounty" : `${bounties.length} bounties`;

  return (
    <section className="stack">
      <div className="page-head">
        <div className="stack" style={{ gap: "0.3rem" }}>
          <h1>Bounties</h1>
          <p className="lede">{countLabel}. Save a draft, then publish and fund a compression bounty.</p>
        </div>
        <Link className="button" to="/bounties/new">
          New bounty
        </Link>
      </div>

      {error ? (
        <div className="error-state" role="alert">
          <p>{error}</p>
          <button className="button secondary" type="button" onClick={handleRetry}>
            Try again
          </button>
        </div>
      ) : null}

      {!error && bounties === null ? <p className="muted">Loading bounties…</p> : null}

      {bounties && bounties.length === 0 ? (
        <div className="empty-panel">
          <img className="mark" src="/favicon.png" alt="" width="56" height="56" />
          <h2>No bounties yet</h2>
          <p className="muted">Write the problem, the reward, and how a solution gets checked.</p>
          <Link className="button" to="/bounties/new">
            Create a bounty
          </Link>
        </div>
      ) : null}

      {bounties && bounties.length > 0 ? (
        <ul className="ledger">
          {bounties.map((bounty) => (
            <li key={bounty.id}>
              <Link className="bounty-link" to={`/bounties/${bounty.id}`}>
                <strong>{bounty.title}</strong>
                <span className="meta muted">
                  {bountyStatusInfo[bounty.status].label}
                  {" · "}
                  <time dateTime={bounty.deadline}>{formatDeadline(bounty.deadline)}</time>
                  {" · "}
                  {rewardNetworkInfo[bounty.rewardNetwork].name}
                </span>
                <span className="ledger-reward">
                  <span className="amount">{bounty.rewardAmount}</span>
                  <span className="unit">{rewardNetworkInfo[bounty.rewardNetwork].unit}</span>
                </span>
                <Chevron />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function Chevron() {
  return (
    <svg className="chevron" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
