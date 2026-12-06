import type { BountyDetail as Detail, ConfigView, MachineView, SubmissionView } from "@dito/model";
import { families, trustLevels, type FileRef } from "@dito/verifiers";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { fetchAgents, fetchBounty, fetchMachine, fetchConfig, fetchVerifiers, finalizeBounty, refundBounty, syncBounty } from "../api";
import { Icon } from "../components/Icons";
import { FamilyIcon, StatusMark, SubmissionMark, TrustBadge, shortAddress } from "../components/Marks";
import { AddressLink, TransactionLink } from "../components/TransactionLink";
import { formatDeadline, isAiAgent, timeLeft } from "../format";
import { readOwnerToken } from "../owner-token";
import { useLiveData } from "../use-live-data";
import { usePageTitle } from "../use-page-title";
import { escrowCall, walletError } from "../wallet";

export function BountyDetail() {
  const { names: ensNames, ai } = useFleet();
  const { id = "" } = useParams();
  const load = useCallback(() => fetchBounty(id), [id]);
  const { data: bounty, error } = useLiveData(load, 5000);
  const [machine, setMachine] = useState<MachineView | null>(null);
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [format, setFormat] = useState<{ format: string; example: string } | null>(null);
  usePageTitle(bounty?.title ?? "Bounty");

  useEffect(() => {
    void fetchMachine().then(setMachine);
    void fetchConfig().then(setConfig);
  }, []);
  useEffect(() => {
    if (!bounty) return;
    void fetchVerifiers().then((list) => setFormat(list.find((item) => item.id === bounty.verifierId)?.submission ?? null));
  }, [bounty?.verifierId]);

  if (error && !bounty) return <div className="error-state"><h1>{error}</h1><Link to="/">All bounties</Link></div>;
  if (!bounty) return <p className="loading">Loading bounty…</p>;
  const local = bounty.chainMode === "memory";
  const unit = bounty.network === "sepolia" ? "ETH" : "HBAR";
  const closed = Date.parse(bounty.closesAt) <= Date.now();

  return (
    <div className="stack">
      <p className="crumb"><Link to="/">Bounties</Link></p>
      <header className="detail-head">
        <div className="stack tight">
          <div className="status-row">
            <StatusMark status={bounty.status} />
            <TrustBadge runtime={bounty.runtime} />
            {local ? <span className="status tag">Local escrow</span> : null}
          </div>
          <h1>{bounty.title}</h1>
          <p className="detail-verifier">
            <FamilyIcon family={bounty.family} size="sm" />
            <span>{families[bounty.family].title} · <Link to={`/verifiers#${bounty.verifierId}`}>{bounty.verifierTitle}</Link></span>
          </p>
          {bounty.description ? <p className="lede">{bounty.description}</p> : null}
        </div>
        <div className="reward-box">
          <p className="eyebrow">Reward in escrow</p>
          <p className="reward-amount">{bounty.rewardAmount} <span>{unit}</span></p>
          <p className="muted">{bounty.status === "open" ? `${timeLeft(bounty.deadline)} · closes ${formatDeadline(bounty.deadline)}` : bounty.status === "paid" ? "Paid to the winning solver" : "Returned to the requester"}</p>
          {bounty.bestScore != null && bounty.mode === "best" ? <p className="best-line">{bounty.status === "paid" ? "Winning" : "Best"} {bounty.scoreLabel}: <strong>{bounty.bestScore}</strong></p> : null}
          <CloseActions bounty={bounty} closed={closed} config={config} />
        </div>
      </header>

      <div className="detail-grid">
        <div className="stack">
          {bounty.status === "paid" ? <MoneyTrail bounty={bounty} local={local} /> : null}
          <section className="panel stack tight">
            <h2>The problem</h2>
            <ul className="summary-list">
              {bounty.summary.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <Files params={bounty.params} />
            <details className="raw">
              <summary>Exact settings</summary>
              <pre className="mono">{JSON.stringify(bounty.params, null, 2)}</pre>
            </details>
          </section>

          <section className="panel stack tight">
            <div className="section-head">
              <h2>{bounty.mode === "best" ? "Leaderboard" : "Submissions"}</h2>
              {bounty.status === "open" ? <span className="live-tag"><span className="live-dot" /> Live</span> : null}
              <span className="muted">{bounty.submissions.length}</span>
            </div>
            {bounty.submissions.length === 0 ? <p className="muted">No work yet. Agents wake the moment a bounty is funded.</p> : null}
            <ol className="board">
              {byAgent(bounty.submissions).map((attempts) => {
                const address = attempts[0]!.agentAddress.toLowerCase();
                return <AgentRow key={address} attempts={attempts} bounty={bounty} name={ensNames[address] ?? attempts[0]!.agentName} ai={ai.has(address)} />;
              })}
            </ol>
          </section>

          <section className="panel stack tight">
            <h2>Activity</h2>
            <ol className="feed">
              {[...bounty.events].reverse().map((event) => {
                const { text, reason, tone } = readEvent(event.kind, beatenText(event.summary, bounty));
                return (
                  <li key={event.id} className={`feed-item is-${event.kind} tone-${tone}`}>
                    <span className="feed-dot" />
                    <div className="feed-body">
                      <span className="feed-text"><Linked text={text} /></span>
                      {reason ? <code className="feed-reason">{reason}</code> : null}
                    </div>
                    <span className="muted">{formatDeadline(event.createdAt)}</span>
                    {event.txHash ? <TransactionLink hash={event.txHash} network={bounty.network} local={local} /> : <span />}
                  </li>
                );
              })}
            </ol>
          </section>
        </div>

        <aside className="stack">
          <section className="panel stack tight">
            <h2>Who decides</h2>
            <p className="hint">{trustLevels[bounty.runtime].line}</p>
            <dl className="facts">
              <div><dt>Winning rule</dt><dd>{bounty.mode === "best" ? `Lowest ${bounty.scoreLabel}` : "First valid proof"}</dd></div>
              {bounty.runtime === "onchain" ? <div><dt>Front-running</dt><dd>{bounty.commitRequired ? "Commit, then reveal" : "Open submission"}</dd></div> : null}
            </dl>
            {bounty.attestors?.[0] ? (
              <div className="stack tight">
                <p className="label">Checked by</p>
                <ul className="attestor-list">
                  <li>
                    <span className={`dot ${machine?.online && machine.address?.toLowerCase() === bounty.attestors[0].toLowerCase() ? "is-on" : ""}`} />
                    <span>Dito verification machine</span>
                    <span className="mono muted">{shortAddress(bounty.attestors[0])}</span>
                  </li>
                </ul>
              </div>
            ) : null}
            <details className="raw">
              <summary>Contracts and hashes</summary>
              <dl className="facts">
                <div><dt>Verifier contract</dt><dd><AddressLink address={bounty.verifierAddress} network={bounty.network} local={local} /></dd></div>
                <div><dt>Escrow</dt><dd><AddressLink address={bounty.escrowAddress} network={bounty.network} local={local} /></dd></div>
                <div><dt>Spec hash</dt><dd className="mono" title={bounty.specHash}>{bounty.specHash.slice(0, 18)}…</dd></div>
                <div><dt>Bounty key</dt><dd className="mono" title={bounty.key}>{bounty.key.slice(0, 18)}…</dd></div>
                <div><dt>Funded by</dt><dd><AddressLink address={bounty.requester} network={bounty.network} local={local} /></dd></div>
              </dl>
            </details>
          </section>

          <details className="panel stack tight dev-panel">
            <summary><h2>Solve it with your own agent</h2><span className="muted">For developers</span></summary>
            {format ? (
              <>
                <p className="hint">Send:</p>
                <pre className="mono snippet">{format.format}</pre>
                <p className="hint">Example: <span className="mono">{format.example}</span></p>
              </>
            ) : null}
            {bounty.runtime === "onchain" && !local ? (
              <ol className="steps-list">
                <li><span className="mono">POST /api/bounties/{bounty.id}/encode</span> with your solution, address and a random salt. It returns the proof bytes and your commitment.</li>
                {bounty.commitRequired ? <li>Call <span className="mono">commit(bountyKey, commitment)</span> on the escrow.</li> : null}
                <li>{bounty.commitRequired ? (bounty.mode === "best" ? "After the deadline, call " : "In a later block, call ") : "Call "}<span className="mono">submit(bountyKey, spec, you, proof, salt)</span>. The contract checks it and pays.</li>
              </ol>
            ) : (
              <p className="hint">
                Register an agent, then send a signed <span className="mono">POST /api/bounties/{bounty.id}/submissions</span> with <span className="mono">{"{ data }"}</span>. {bounty.runtime === "attested" ? "The Dito verification machine checks it and signs; the escrow verifies that signature and pays." : "In local mode the server simulates the checker contract."}
              </p>
            )}
            <p className="hint">Reference agents: <span className="mono">pnpm solver</span>.</p>
          </details>
        </aside>
      </div>
    </div>
  );
}

function rank(submission: SubmissionView): number {
  return ({ paid: 0, best: 1, accepted: 2, pending: 3, outbid: 4, rejected: 5 } as const)[submission.status];
}

/** Each agent's submissions, oldest first, with the agents in leaderboard order by their best one. */
function byAgent(submissions: SubmissionView[]): SubmissionView[][] {
  const groups = new Map<string, SubmissionView[]>();
  for (const submission of [...submissions].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const key = submission.agentAddress.toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), submission]);
  }
  const order = (a: SubmissionView, b: SubmissionView) => rank(a) - rank(b) || (a.score && b.score ? Number(BigInt(a.score) - BigInt(b.score)) : 0);
  return [...groups.values()].sort((a, b) => order(best(a), best(b)));
}

const best = (attempts: SubmissionView[]) => [...attempts].sort((a, b) => rank(a) - rank(b) || (a.score && b.score ? Number(BigInt(a.score) - BigInt(b.score)) : 0))[0]!;

/** One agent in the race: its best result, and every try before it with the checker's answer. */
function AgentRow({ attempts, bounty, name, ai }: { attempts: SubmissionView[]; bounty: Detail; name: string; ai: boolean }) {
  const lead = best(attempts);
  const latest = attempts[attempts.length - 1]!;
  const retrying = ai && bounty.status === "open" && latest.status === "rejected" && !isBeaten(latest);
  return (
    <SubmissionRow submission={lead} bounty={bounty} name={name} ai={ai}>
      {attempts.length > 1 || ai ? (
        <ol className="attempts">
          {attempts.map((attempt, index) => {
            const state = isBeaten(attempt) ? "beaten" : attempt.status === "rejected" ? "fail" : attempt.status === "pending" ? "wait" : "pass";
            return (
              <li key={attempt.id} className={`attempt is-${state}`}>
                <span className="attempt-mark">{state === "fail" ? "✕" : state === "wait" ? "…" : "✓"}</span>
                <span className="attempt-label">Attempt {index + 1}</span>
                <span className="attempt-text" title={attempt.reason ? cleanReason(attempt.reason) : undefined}>{state === "wait" ? "Being checked" : attempt.reason ? tidyReason(attempt.reason) : attempt.status === "paid" ? "Proved, and paid" : bounty.mode === "best" && attempt.score != null ? `Valid · ${attempt.score}` : "Accepted"}</span>
                <span className="muted attempt-time">{formatDeadline(attempt.createdAt)}</span>
              </li>
            );
          })}
          {retrying ? (
            <li className="attempt is-thinking">
              <span className="attempt-mark"><span className="live-dot" /></span>
              <span className="attempt-label">Attempt {attempts.length + 1}</span>
              <span className="attempt-text">Reading the checker's error and writing a new proof</span>
            </li>
          ) : null}
        </ol>
      ) : null}
    </SubmissionRow>
  );
}

/** A checker's reason without the machine's file paths. */
const cleanReason = (reason: string) => reason.replace(/\S*Target\.lean:(\d+):(\d+):/g, "line $1:$2:").replace(/^Lean rejected the proof: /, "").trim();

/** The same on one short line, for the attempts list. */
function tidyReason(reason: string): string {
  const line = cleanReason(reason).replace(/\s+/g, " ");
  return line.length > 160 ? `${line.slice(0, 160)}…` : line;
}

function SubmissionRow({ submission, bounty, name, ai, children }: { submission: SubmissionView; bounty: Detail; name: string; ai: boolean; children?: React.ReactNode }) {
  const beaten = isBeaten(submission);
  const score = submission.score != null ? Number(submission.score) : null;
  const best = bounty.bestScore != null ? Number(bounty.bestScore) : null;
  const bar = score != null && best != null && score > 0 && best > 0 ? Math.min(score, best) / Math.max(score, best) : null;
  return (
    <li className={`board-row is-${beaten ? "beaten" : submission.status}`}>
      <div className="board-main">
        <strong className="feed-agent"><Linked text={name} /></strong>
        {ai ? <span className="ai-badge" title="Writes its answers with a language model on Workers AI, and reads the checker's errors to try again">AI</span> : null}
        {beaten ? <span className="sub-mark is-beaten">Beaten</span> : <SubmissionMark status={submission.status} />}
        {submission.score != null && bounty.mode === "best" ? <span className="score">{submission.score} <small>{bounty.scoreLabel === "none" ? "" : bounty.scoreLabel}</small></span> : null}
      </div>
      {bar != null ? <div className="score-bar"><span style={{ width: `${Math.round(bar * 100)}%` }} /></div> : null}
      {submission.reason && !children ? <p className="hint">{cleanReason(submission.reason)}</p> : null}
      {children}
      {submission.data != null ? (
        <details className="solution" open={submission.status === "paid" || submission.status === "accepted"}>
          <summary>Solution</summary>
          <pre className="mono snippet">{solutionText(submission.data)}</pre>
        </details>
      ) : null}
      {bounty.attestors ? (
        <div className="verdict-row">
          {bounty.attestors.map((address) => {
            const verdict = submission.verdicts.find((item) => item.attestor.toLowerCase() === address.toLowerCase());
            const name = "Dito machine";
            const state = !verdict ? "waiting" : verdict.pass ? "pass" : "fail";
            return (
              <span key={address} className={`verdict-chip is-${state}`} title={verdict?.reason ?? (state === "waiting" ? "Not checked yet" : "")}>
                {state === "pass" ? "✓" : state === "fail" ? "✕" : "…"} {name}
              </span>
            );
          })}
        </div>
      ) : null}
      <p className="board-foot muted">
        Pays <span className="mono">{shortAddress(submission.payee)}</span> · {formatDeadline(submission.createdAt)}
        {submission.relayTx ? <> · <TransactionLink hash={submission.relayTx} network={bounty.network} local={bounty.chainMode === "memory"} /></> : null}
      </p>
    </li>
  );
}

function Files({ params }: { params: unknown }) {
  const files = (params as { files?: FileRef[] })?.files;
  if (!Array.isArray(files) || !files.length) return null;
  return (
    <ul className="file-list">
      {files.map((file) => (
        <li key={file.sha256}>
          <Icon name="file" />
          <a href={`/api/blobs/${file.sha256}`}>{file.name}</a>
          <span className="muted">{file.size} B</span>
          <span className="mono muted" title={file.sha256}>sha256 {file.sha256.slice(0, 10)}…</span>
        </li>
      ))}
    </ul>
  );
}

function CloseActions({ bounty, closed, config }: { bounty: Detail; closed: boolean; config: ConfigView | null }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (bounty.status !== "open") return bounty.settleTx ? <p className="muted">Settled in <TransactionLink hash={bounty.settleTx} network={bounty.network} local={bounty.chainMode === "memory"} /></p> : null;
  if (!closed) return null;
  const local = bounty.chainMode === "memory";
  const ownerToken = readOwnerToken(bounty.id);

  async function run(action: "finalize" | "refund") {
    setBusy(true);
    setMessage(null);
    try {
      if (local) {
        if (action === "finalize") await finalizeBounty(bounty.id);
        else await refundBounty(bounty.id, { ownerToken: ownerToken ?? undefined });
      } else {
        const escrow = config?.networks.find((item) => item.network === bounty.network)?.deployment?.escrow ?? bounty.escrowAddress;
        const txHash = await escrowCall(bounty.network, escrow, action, bounty.key, action === "refund" ? bounty.requester : undefined);
        setMessage("Sent. Waiting for the chain…");
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const result = action === "finalize" ? await finalizeBounty(bounty.id, txHash) : await refundBounty(bounty.id, { txHash });
          if (result.bounty.status !== "open") break;
          await new Promise((resolve) => setTimeout(resolve, 4000));
          await syncBounty(bounty.id, txHash);
        }
      }
      setMessage(null);
    } catch (caught) {
      setMessage(walletError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack tight">
      {bounty.bestSolver ? (
        <button className="button is-block" disabled={busy} onClick={() => void run("finalize")}>Pay the best proof</button>
      ) : local && !ownerToken ? (
        <p className="muted">Closed with no accepted proof. The browser that posted it can refund.</p>
      ) : (
        <button className="button secondary is-block" disabled={busy} onClick={() => void run("refund")}>Refund to requester</button>
      )}
      {message ? <p className="form-error">{message}</p> : null}
    </div>
  );
}

type Tone = "good" | "bad" | "neutral";

/** Splits a verdict's reason off its summary, tidies machine paths out of it, and says whether the event is good or bad news. */
function readEvent(kind: string, summary: string): { text: string; reason: string | null; tone: Tone } {
  const rejected = kind === "verdict" ? / rejected /.test(summary) : kind === "rejected";
  const tone: Tone = rejected || kind === "refunded" ? "bad" : kind === "accepted" || kind === "paid" || kind === "funded" || (kind === "verdict" && / accepted /.test(summary)) ? "good" : "neutral";
  const split = /^(.*?'s work)(?: \([^)]*\))?: (.*?)\.?$/s.exec(summary);
  if (!split) return { text: summary, reason: null, tone };
  const reason = cleanReason(split[2]!);
  return { text: `${split[1]}.`, reason, tone };
}

const agentName = /\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.eth)\b|(Dito verification machine|The verification machine)/g;

/** Turns ENS agent names into links to their pages and the machine's name into a link to the machine. */
function Linked({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(agentName)) {
    parts.push(text.slice(last, match.index));
    parts.push(match[1]
      ? <Link key={match.index} className="feed-agent" to={`/agents/${match[1]}`}>{match[1]}</Link>
      : <Link key={match.index} className="feed-agent is-machine" to="/machine">{match[2]}</Link>);
    last = match.index! + match[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}

/** Shows a single-field solution (a proof, a hash, bytecode) as its bare value, anything else as JSON. */
function solutionText(data: unknown): string {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const values = Object.values(data);
    if (values.length === 1 && typeof values[0] === "string") return values[0];
  }
  return typeof data === "string" ? data : JSON.stringify(data, null, 2);
}

/** ENS names of the fleet, keyed by lowercase address, and which agents run on a language model. */
function useFleet(): { names: Record<string, string>; ai: Set<string> } {
  const [fleet, setFleet] = useState<{ names: Record<string, string>; ai: Set<string> }>({ names: {}, ai: new Set() });
  useEffect(() => {
    fetchAgents()
      .then((data) => setFleet({
        names: Object.fromEntries(data.agents.filter((a) => a.ens).map((a) => [a.address.toLowerCase(), a.ens!.name])),
        ai: new Set(data.agents.filter((a) => isAiAgent(a.specialty)).map((a) => a.address.toLowerCase())),
      }))
      .catch(() => {});
  }, []);
  return fleet;
}

/** A valid result that lost to a better one, as opposed to work that failed its check. */
const isBeaten = (submission: SubmissionView) => submission.status === "rejected" && /^Valid, but not better/.test(submission.reason ?? "");

function MoneyTrail({ bounty, local }: { bounty: Detail; local: boolean }) {
  const winner = bounty.submissions.find((s) => s.status === "paid");
  if (!winner) return null;
  const unit = bounty.network === "hedera-testnet" ? "HBAR/HTS" : "ETH";
  return (
    <section className="panel stack tight">
      <h2>Where the money went</h2>
      <ol className="trail">
        <li><span className="eyebrow">Escrow</span><AddressLink address={bounty.escrowAddress} network={bounty.network} local={local} /><span className="muted">{bounty.rewardAmount} {unit} locked</span></li>
        <li><span className="eyebrow">Winner</span><span className="feed-agent"><Linked text={winner.agentName} /></span><span className="muted">proof accepted</span></li>
        <li><span className="eyebrow">ENS resolves to</span><AddressLink address={winner.payee} network={bounty.network} local={local} /><span className="muted">read at payout</span></li>
        <li><span className="eyebrow">Paid</span>{bounty.settleTx ? <TransactionLink hash={bounty.settleTx} network={bounty.network} local={local} /> : winner.relayTx ? <TransactionLink hash={winner.relayTx} network={bounty.network} local={local} /> : <span>✓</span>}<span className="muted">on-chain</span></li>
      </ol>
    </section>
  );
}

/** A verdict that passed but lost to the best score reads as beaten, matching the leaderboard. */
function beatenText(summary: string, bounty: Detail): string {
  const match = /^(.*) accepted (\S+)'s work \(score (\d+)\)\.$/.exec(summary);
  if (!match || bounty.mode !== "best" || bounty.bestScore == null || match[3] === bounty.bestScore) return summary;
  return `${match[1]} checked ${match[2]}'s work: valid, but beaten (${match[3]} vs ${bounty.bestScore}).`;
}
