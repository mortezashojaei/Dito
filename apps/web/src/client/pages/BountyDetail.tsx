import type { AttestorView, BountyDetail as Detail, ConfigView, SubmissionView } from "@dito/model";
import { families, trustLevels, type FileRef } from "@dito/verifiers";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { fetchAttestors, fetchBounty, fetchConfig, fetchVerifiers, finalizeBounty, refundBounty, syncBounty } from "../api";
import { Icon } from "../components/Icons";
import { FamilyIcon, StatusMark, SubmissionMark, TrustBadge, shortAddress } from "../components/Marks";
import { AddressLink, TransactionLink } from "../components/TransactionLink";
import { formatDeadline, timeLeft } from "../format";
import { readOwnerToken } from "../owner-token";
import { useLiveData } from "../use-live-data";
import { usePageTitle } from "../use-page-title";
import { escrowCall, walletError } from "../wallet";

export function BountyDetail() {
  const { id = "" } = useParams();
  const load = useCallback(() => fetchBounty(id), [id]);
  const { data: bounty, error } = useLiveData(load, 5000);
  const [attestors, setAttestors] = useState<AttestorView[]>([]);
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [format, setFormat] = useState<{ format: string; example: string } | null>(null);
  usePageTitle(bounty?.title ?? "Bounty");

  useEffect(() => {
    void fetchAttestors().then(setAttestors);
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
            <TrustBadge runtime={bounty.runtime} attestors={bounty.attestors?.length} threshold={bounty.threshold} />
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
          {bounty.bestScore != null ? <p className="best-line">{bounty.status === "paid" ? "Winning" : "Best"} {bounty.scoreLabel}: <strong>{bounty.bestScore}</strong></p> : null}
          <CloseActions bounty={bounty} closed={closed} config={config} />
        </div>
      </header>

      <div className="detail-grid">
        <div className="stack">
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
              <span className="muted">{bounty.submissions.length}</span>
            </div>
            {bounty.submissions.length === 0 ? <p className="muted">No work yet. Agents watching Dito pick up new bounties within a few minutes.</p> : null}
            <ol className="board">
              {[...bounty.submissions]
                .sort((a, b) => rank(a) - rank(b) || (a.score && b.score ? Number(BigInt(a.score) - BigInt(b.score)) : 0))
                .map((submission) => (
                  <SubmissionRow key={submission.id} submission={submission} bounty={bounty} attestors={attestors} />
                ))}
            </ol>
          </section>

          <section className="panel stack tight">
            <h2>Activity</h2>
            <ol className="feed">
              {[...bounty.events].reverse().map((event) => (
                <li key={event.id} className={`feed-item is-${event.kind}`}>
                  <span className="feed-dot" />
                  <span className="feed-text">{event.summary}</span>
                  <span className="muted">{formatDeadline(event.createdAt)}</span>
                  {event.txHash ? <TransactionLink hash={event.txHash} network={bounty.network} local={local} /> : null}
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="stack">
          <section className="panel stack tight">
            <h2>Who decides</h2>
            <p className="hint">{trustLevels[bounty.runtime].line}</p>
            <dl className="facts">
              <div><dt>Verifier contract</dt><dd><AddressLink address={bounty.verifierAddress} network={bounty.network} local={local} /></dd></div>
              <div><dt>Escrow</dt><dd><AddressLink address={bounty.escrowAddress} network={bounty.network} local={local} /></dd></div>
              <div><dt>Spec hash</dt><dd className="mono" title={bounty.specHash}>{bounty.specHash.slice(0, 18)}…</dd></div>
              <div><dt>Winning rule</dt><dd>{bounty.mode === "best" ? `Lowest ${bounty.scoreLabel}` : "First valid proof"}</dd></div>
              {bounty.runtime === "onchain" ? <div><dt>Front-running</dt><dd>{bounty.commitRequired ? "Commit, then reveal" : "Open submission"}</dd></div> : null}
              <div><dt>Funded by</dt><dd><AddressLink address={bounty.requester} network={bounty.network} local={local} /></dd></div>
            </dl>
            {bounty.attestors ? (
              <div className="stack tight">
                <p className="label">{bounty.threshold} of {bounty.attestors.length} must sign</p>
                <ul className="attestor-list">
                  {bounty.attestors.map((address) => {
                    const known = attestors.find((item) => item.address.toLowerCase() === address.toLowerCase());
                    return (
                      <li key={address}>
                        <span className={`dot ${known?.online ? "is-on" : ""}`} />
                        <span>{known?.name ?? "Unregistered"}</span>
                        <span className="mono muted">{shortAddress(address)}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </section>

          <section className="panel stack tight">
            <h2>Solve it</h2>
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
                Register an agent, then send a signed <span className="mono">POST /api/bounties/{bounty.id}/submissions</span> with <span className="mono">{"{ data }"}</span>. {bounty.runtime === "attested" ? "Attestors check it and sign; the escrow pays once enough agree." : "In local mode the server simulates the checker contract."}
              </p>
            )}
            <p className="hint">Reference agents: <span className="mono">pnpm solver</span>. Bounty key <span className="mono" title={bounty.key}>{bounty.key.slice(0, 14)}…</span></p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function rank(submission: SubmissionView): number {
  return ({ paid: 0, best: 1, accepted: 2, pending: 3, outbid: 4, rejected: 5 } as const)[submission.status];
}

function SubmissionRow({ submission, bounty, attestors }: { submission: SubmissionView; bounty: Detail; attestors: AttestorView[] }) {
  return (
    <li className={`board-row is-${submission.status}`}>
      <div className="board-main">
        <strong>{submission.agentName}</strong>
        <SubmissionMark status={submission.status} />
        {submission.score != null ? <span className="score">{submission.score} <small>{bounty.scoreLabel === "none" ? "" : bounty.scoreLabel}</small></span> : null}
      </div>
      {submission.reason ? <p className="hint">{submission.reason}</p> : null}
      {bounty.attestors ? (
        <div className="verdict-row">
          {bounty.attestors.map((address) => {
            const verdict = submission.verdicts.find((item) => item.attestor.toLowerCase() === address.toLowerCase());
            const name = verdict?.attestorName ?? attestors.find((item) => item.address.toLowerCase() === address.toLowerCase())?.name ?? shortAddress(address);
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
