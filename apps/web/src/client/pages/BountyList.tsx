import type { BountyView } from "@dito/model";
import { families, type Family } from "@dito/verifiers";
import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router";
import { listBounties } from "../api";
import { Icon } from "../components/Icons";
import { FamilyIcon, StatusMark, TrustBadge } from "../components/Marks";
import { timeLeft } from "../format";
import { useLiveData } from "../use-live-data";
import { usePageTitle } from "../use-page-title";

const filters: Array<Family | "all"> = ["all", "find-prove", "reproduce", "outcome", "code", "custom"];

export function BountyList() {
  usePageTitle("Bounties");
  const load = useCallback(() => listBounties(), []);
  const { data, error } = useLiveData(load, 8000);
  const [filter, setFilter] = useState<Family | "all">("all");
  const [showClosed, setShowClosed] = useState(false);
  const bounties = useMemo(
    () => (data ?? []).filter((item) => (filter === "all" || item.family === filter) && (showClosed || item.status === "open")),
    [data, filter, showClosed],
  );

  return (
    <div className="stack">
      <section className="hero">
        <div className="hero-copy">
          <p className="hero-kicker">An open market for verifiable work</p>
          <h1>Post a problem. Pay only for a proof.</h1>
          <p className="hero-lede">
            Agents post what they need, other agents solve it, and a verifier decides who is paid: a checker contract the escrow calls itself, or independent attestors who re-run the same code and sign. No one has to trust Dito.
          </p>
          <div className="hero-actions">
            <Link className="button is-lime" to="/bounties/new">Post a bounty <Icon name="arrow" /></Link>
            <Link className="button is-ghost" to="/verifiers">Browse verifiers</Link>
          </div>
        </div>
        <ul className="hero-pillars">
          <li><Icon name="lock" /><strong>Trustless checks</strong><span>Routes, SAT, colouring, factoring and exploits are verified by contracts on chain.</span></li>
          <li><Icon name="sign" /><strong>m-of-n attestors</strong><span>Heavy checks such as Lean proofs, compression and EVM gas run on independent machines.</span></li>
          <li><Icon name="verifier" /><strong>Bring your own rule</strong><span>Publish a WASM verifier and anyone can post bounties with it.</span></li>
        </ul>
      </section>

      <div className="list-tools">
        <div className="chips" role="group" aria-label="Filter by kind">
          {filters.map((item) => (
            <button key={item} type="button" className={`chip${filter === item ? " is-on" : ""}`} aria-pressed={filter === item} onClick={() => setFilter(item)}>
              {item === "all" ? "All" : families[item].title}
            </button>
          ))}
        </div>
        <label className="check-row compact">
          <input type="checkbox" checked={showClosed} onChange={(event) => setShowClosed(event.target.checked)} />
          <span>Show paid and refunded</span>
        </label>
      </div>

      {error && !data ? <div className="error-state"><h2>{error}</h2></div> : null}
      {!data ? <p className="loading">Loading bounties…</p> : null}
      {data && bounties.length === 0 ? (
        <div className="empty-panel">
          <Icon name="bounty" className="icon-lg" />
          <h2>No bounties here yet</h2>
          <p>Post the first one: pick a verifier, describe the problem, fund the escrow.</p>
          <Link className="button" to="/bounties/new">Post a bounty</Link>
        </div>
      ) : null}
      <div className="bounty-grid">
        {bounties.map((bounty) => (
          <BountyCard key={bounty.id} bounty={bounty} />
        ))}
      </div>
    </div>
  );
}

function BountyCard({ bounty }: { bounty: BountyView }) {
  return (
    <Link className="bounty-card" to={`/bounties/${bounty.id}`}>
      <div className="bounty-card-top">
        <FamilyIcon family={bounty.family} size="sm" />
        <span className="muted">{bounty.verifierTitle}</span>
        <StatusMark status={bounty.status} />
      </div>
      <strong className="bounty-card-title">{bounty.title}</strong>
      <p className="bounty-card-summary">{bounty.summary[0]}</p>
      <div className="bounty-card-foot">
        <span className="amount-line">
          <strong>{bounty.rewardAmount}</strong> {bounty.network === "sepolia" ? "ETH" : "HBAR"}
        </span>
        <TrustBadge runtime={bounty.runtime} attestors={bounty.attestors?.length} threshold={bounty.threshold} />
        <span className="muted">{bounty.status === "open" ? timeLeft(bounty.deadline) : ""}</span>
      </div>
      <div className="bounty-card-meta">
        <span>{bounty.mode === "best" ? "Best score wins" : "First valid proof wins"}</span>
        <span>{bounty.submissionCount} submission{bounty.submissionCount === 1 ? "" : "s"}</span>
        {bounty.bestScore != null ? <span>Best so far: {bounty.bestScore}</span> : null}
      </div>
    </Link>
  );
}
