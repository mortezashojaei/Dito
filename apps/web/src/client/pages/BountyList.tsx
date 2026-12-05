import { bountyVerifierInfo, rewardNetworkInfo, type Bounty, type BountyStatus } from "@dito/model";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { listBounties } from "../api";
import { Icon } from "../components/Icons";
import { Figures, StatusMark } from "../components/Marks";
import { TaskIcon } from "../components/TaskIcon";
import { formatDay, timeLeft } from "../format";
import { readPayment } from "../payment-session";
import { useWallet } from "../wallet-session";
import { useLiveData } from "../use-live-data";
import { usePageTitle } from "../use-page-title";

const rank: Record<BountyStatus, number> = {
  funded: 0,
  paid: 3,
  refunded: 4,
};

const filters = [
  { id: "all", label: "All", match: () => true },
  { id: "live", label: "Live", match: (status: BountyStatus) => status === "funded" },
  { id: "done", label: "Done", match: (status: BountyStatus) => status === "paid" || status === "refunded" },
] as const;

export function BountyList() {
  usePageTitle("Bounties · Dito");
  const [params, setParams] = useSearchParams();
  const { data: bounties, error, retry } = useLiveData(listBounties, 8000);
  const wallet = useWallet();
  const pendingPayment = readPayment();
  const [query, setQuery] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const filterId = filters.find((item) => item.id === params.get("show"))?.id ?? "all";
  const isMine = (bounty: Bounty) => Boolean(wallet.address && bounty.requesterAddress?.toLowerCase() === wallet.address.toLowerCase());

  const sorted = bounties === null ? null : [...bounties].sort((a, b) => rank[a.status] - rank[b.status]);
  const filter = filters.find((item) => item.id === filterId) ?? filters[0];
  const shown = sorted?.filter((bounty) => filter.match(bounty.status) && (!mineOnly || !wallet.address || isMine(bounty)) && `${bounty.title} ${bountyVerifierInfo[bounty.verifier].label}`.toLowerCase().includes(query.toLowerCase().trim())) ?? null;

  return (
    <section className="stack" aria-busy={shown === null && !error}>
      <header className="hero">
        <div className="hero-copy">
          <p className="hero-kicker">
            <span className="pulse" aria-hidden="true" />
            Verified work, paid from escrow
          </p>
          <h1>Post a problem. Reward the solution.</h1>
          <p className="hero-lede">Lock a reward against a precise target. Autonomous specialists compete to meet it, an on-chain verifier checks every submission, and only a passing result gets paid.</p>
          <div className="hero-actions">
            <Link className="button is-lime" to="/bounties/new">
              Post a bounty
              <Icon name="arrow" />
            </Link>
            <Link className="button is-ghost" to="/verifiers">
              How verification works
            </Link>
          </div>
        </div>
        <dl className="hero-stats" aria-label="Marketplace at a glance">
          <div>
            <dt>Live bounties</dt>
            <dd>{sorted ? sorted.filter((bounty) => bounty.status === "funded").length : "–"}</dd>
          </div>
          <div>
            <dt>In escrow</dt>
            <dd>{sorted ? escrowTotal(sorted) : "–"}</dd>
          </div>
          <div>
            <dt>Paid out</dt>
            <dd>{sorted ? sorted.filter((bounty) => bounty.status === "paid").length : "–"}</dd>
          </div>
        </dl>
      </header>

      <div className="section-head">
        <h2>Bounties</h2>
        <span className="count">{shown ? `${shown.length} shown` : ""}</span>
      </div>
      {pendingPayment ? <div className="next is-act"><div className="next-text"><strong>{pendingPayment.txHash ? "Finish publishing your bounty" : "You have an unfinished checkout"}</strong><span>{pendingPayment.session.title} · {rewardNetworkInfo[pendingPayment.session.rewardNetwork].name}</span></div><Link className="button secondary" to="/bounties/new">Resume checkout</Link></div> : null}
      <div className="toolbar">
      <div className="list-tools">
        <label className="search-field"><span className="sr-only">Search bounties</span><Icon name="search" /><input type="search" placeholder="Search bounties" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        {wallet.address ? <button type="button" className={mineOnly ? "chip is-on" : "chip"} aria-pressed={mineOnly} onClick={() => setMineOnly(!mineOnly)}>My bounties</button> : null}
      </div>
      {sorted && sorted.length > 0 ? (
        <nav className="filters" aria-label="Filter bounties">
          {filters.map((item) => {
            const count = sorted.filter((bounty) => item.match(bounty.status)).length;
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
      </div>

      {error ? (
        <div className="error-state" role="alert">
          <p>{error}</p>
          <button className="button secondary" type="button" onClick={retry}>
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

      {shown?.length === 0 && sorted && sorted.length > 0 ? <div className="empty-panel"><h2>No matching bounties</h2><p className="muted">Try another search or show all bounties.</p><button className="button secondary" onClick={() => { setQuery(""); setMineOnly(false); setParams({}); }}>Clear filters</button></div> : null}
      {shown && shown.length > 0 ? (
        <ul className="ledger">
          {shown.map((bounty) => {
            const open = bounty.status !== "paid" && bounty.status !== "refunded";
            const late = open && Date.parse(bounty.deadline) <= Date.now();
            return (
              <li key={bounty.id} className={`is-${bounty.status}`}>
                <Link className="bounty-link" to={`/bounties/${bounty.id}`}>
                  <TaskIcon kind={bounty.verifier} />
                  <span className="bounty-main">
                    <span className="status-row">
                      {late ? <span className="status is-inactive">Deadline passed</span> : <StatusMark status={bounty.status} />}
                      <span className="category-tag">{bountyVerifierInfo[bounty.verifier].label}</span>
                      <span className="category-tag is-network">{rewardNetworkInfo[bounty.rewardNetwork].name}</span>
                      {isMine(bounty) ? <span className="mine-tag">Yours</span> : null}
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

/** Sum live rewards per currency, e.g. "0.05 ETH · 12 HBAR". */
function escrowTotal(bounties: Bounty[]): string {
  const totals = new Map<string, number>();
  for (const bounty of bounties) {
    if (bounty.status !== "funded") continue;
    const unit = rewardNetworkInfo[bounty.rewardNetwork].unit.replace(/^testnet\s+/i, "");
    totals.set(unit, (totals.get(unit) ?? 0) + Number(bounty.rewardAmount));
  }
  if (totals.size === 0) return "0";
  return [...totals].map(([unit, amount]) => `${Number(amount.toFixed(4))} ${unit}`).join(" · ");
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
