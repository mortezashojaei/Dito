import { bountyVerifierInfo, rewardNetworkInfo, type Bounty, type BountyStatus } from "@dito/model";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiError, listBounties } from "../api";
import { Icon } from "../components/Icons";
import { Figures, StatusMark } from "../components/Marks";
import { readEditToken } from "../edit-token";
import { formatDay, timeLeft } from "../format";
import { usePageTitle } from "../use-page-title";

const rank: Record<BountyStatus, number> = {
  funded: 0,
  published: 1,
  draft: 2,
  paid: 3,
  refunded: 4,
};

const filters = [
  { id: "all", label: "All", match: () => true },
  { id: "live", label: "Live", match: (status: BountyStatus) => status === "funded" },
  { id: "open", label: "Needs funding", match: (status: BountyStatus) => status === "published" },
  { id: "draft", label: "Drafts", match: (status: BountyStatus) => status === "draft" },
  { id: "done", label: "Done", match: (status: BountyStatus) => status === "paid" || status === "refunded" },
] as const;

type FilterId = (typeof filters)[number]["id"];

export function BountyList() {
  usePageTitle("Bounties · Dito");
  const [params, setParams] = useSearchParams();
  const [bounties, setBounties] = useState<Bounty[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const filterId = (filters.find((item) => item.id === params.get("show"))?.id ?? "all") as FilterId;

  useEffect(() => {
    let cancelled = false;
    function load() {
      listBounties()
        .then((next) => {
          if (!cancelled) {
            setBounties(next);
            setError(null);
          }
        })
        .catch((caught: unknown) => {
          if (!cancelled) setError(caught instanceof ApiError ? caught.message : "The list didn't load.");
        });
    }
    load();
    const timer = window.setInterval(load, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [attempt]);

  function handleRetry() {
    setError(null);
    setBounties(null);
    setAttempt((value) => value + 1);
  }

  const sorted = bounties === null ? null : [...bounties].sort((a, b) => rank[a.status] - rank[b.status]);
  const filter = filters.find((item) => item.id === filterId) ?? filters[0];
  const shown = sorted?.filter((bounty) => filter.match(bounty.status)) ?? null;

  return (
    <section className="stack" aria-busy={shown === null && !error}>
      <div className="page-head">
        <h1>Bounties</h1>
        <Link className="button" to="/bounties/new">
          Post a bounty
        </Link>
      </div>

      {sorted && sorted.length > 0 ? (
        <nav className="filters" aria-label="Filter bounties">
          {filters.map((item) => {
            const count = sorted.filter((bounty) => item.match(bounty.status)).length;
            if (item.id !== "all" && count === 0) return null;
            return (
              <button
                key={item.id}
                type="button"
                className={item.id === filterId ? "chip is-on" : "chip"}
                aria-pressed={item.id === filterId}
                onClick={() => setParams(item.id === "all" ? {} : { show: item.id }, { replace: true })}
              >
                {item.id === "live" ? <span className="pulse" aria-hidden="true" /> : null}
                {item.label}
                <span className="count-pill">{count}</span>
              </button>
            );
          })}
        </nav>
      ) : null}

      {error && !sorted ? (
        <div className="error-state" role="alert">
          <p>{error}</p>
          <button className="button secondary" type="button" onClick={handleRetry}>
            Try again
          </button>
        </div>
      ) : null}

      {!error && shown === null ? <SkeletonList /> : null}

      {sorted && sorted.length === 0 ? (
        <div className="empty-panel">
          <Icon name="bounty" className="icon-lg" />
          <h2>No bounties yet</h2>
          <Link className="button" to="/bounties/new">
            Post the first one
          </Link>
        </div>
      ) : null}

      {shown && shown.length > 0 ? (
        <ul className="ledger">
          {shown.map((bounty) => {
            const open = bounty.status !== "paid" && bounty.status !== "refunded";
            const late = open && Date.parse(bounty.deadline) <= Date.now();
            const mine = bounty.status === "draft" && Boolean(readEditToken(bounty.id));
            return (
              <li key={bounty.id} className={`is-${bounty.status}`}>
                <Link className="bounty-link" to={`/bounties/${bounty.id}`}>
                  <span className="bounty-main">
                    <span className="status-row">
                      <StatusMark status={bounty.status} />
                      {mine ? <span className="mine-tag">Yours</span> : null}
                    </span>
                    <strong>{bounty.title}</strong>
                    {bounty.verifier === "compression" && bounty.task ? (
                      <>
                        <span className="file-name">
                          <Icon name="file" />
                          {bounty.task.fileName}
                        </span>
                        <Figures
                          compact
                          items={[
                            { label: "File", bytes: bounty.task.byteLength },
                            { label: "At most", bytes: bounty.task.targetBytes },
                          ]}
                        />
                      </>
                    ) : (
                      <span className="muted">{bountyVerifierInfo[bounty.verifier].line}</span>
                    )}
                  </span>
                  <span className="ledger-reward">
                    <span className="amount">{bounty.rewardAmount}</span>
                    <span className="unit">{rewardNetworkInfo[bounty.rewardNetwork].unit}</span>
                    <time className={late ? "meta is-late" : "meta muted"} dateTime={bounty.deadline}>
                      {open ? timeLeft(bounty.deadline) : formatDay(bounty.deadline)}
                    </time>
                  </span>
                  <Chevron />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

function SkeletonList() {
  return (
    <ul className="ledger is-skeleton" role="status" aria-label="Loading">
      {[0, 1, 2].map((index) => (
        <li key={index}>
          <span className="bone is-short" />
          <span className="bone" />
          <span className="bone is-bar" />
        </li>
      ))}
    </ul>
  );
}

function Chevron() {
  return (
    <svg className="chevron" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
