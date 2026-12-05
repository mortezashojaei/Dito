import { rewardNetworkInfo, type BountyDetail } from "@dito/model";
import { useState } from "react";
import { Link } from "react-router";
import { ApiError, confirmRefund, refundLocally, type ChainConfig } from "../api";
import { readOwnerToken } from "../owner-token";
import { useWallet } from "../wallet-session";
import { formatBytes, formatDeadline } from "../format";
import { refundWithWallet, walletError } from "../wallet";
import { progressTitle, submissionLabel } from "../submission-label";
import { Icon, type IconName } from "./Icons";

type Step = {
  tone: "act" | "live" | "done" | "quiet";
  icon: IconName;
  title: string;
  line?: string | undefined;
  action?: { label: string; busy: string; run: () => Promise<void>; disabled?: boolean; secondary?: boolean } | undefined;
  link?: { label: string; to: string } | undefined;
};

/** One card that says what happens next, and holds the single action for it. */
export function NextStep(props: { bounty: BountyDetail; config: ChainConfig | null; onChange: (bounty: BountyDetail) => void }) {
  const { bounty, config } = props;
  const wallet = useWallet();
  const token = readOwnerToken(bounty.id);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const unit = rewardNetworkInfo[bounty.rewardNetwork].unit;
  const reward = `${bounty.rewardAmount} ${unit}`;
  const settlement = bounty.rewardNetwork === "hedera-testnet" ? config?.hedera : config;

  const local = config?.mode === "memory" && bounty.rewardNetwork !== "hedera-testnet";
  const owner = local ? Boolean(token) : Boolean(wallet.address && wallet.address.toLowerCase() === bounty.requesterAddress?.toLowerCase());
  const late = Date.parse(bounty.deadline) <= Date.now();
  const refundKey = `dito.refund.${bounty.id}`;
  const [refundHash, setRefundHash] = useState<string | null>(() => {
    try { return localStorage.getItem(refundKey); } catch { return null; }
  });
  const step = describe();
  if (!step) return null;

  async function run(work: () => Promise<void>) {
    setError(null);
    setPending(true);
    try {
      await work();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : walletError(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
    <section className={`next is-${step.tone}`} aria-live="polite">
      <span className="next-icon">
        <Icon name={step.icon} />
      </span>
      <div className="next-text">
        <strong>{step.title}</strong>
        {step.line ? <span>{step.line}</span> : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div className="next-actions">
        {step.link ? (
          <Link className="button secondary" to={step.link.to}>
            {step.link.label}
          </Link>
        ) : null}
        {step.action ? (
          <button
            className={step.action.secondary ? "button secondary" : "button"}
            type="button"
            disabled={pending || step.action.disabled}
            onClick={() => void run(step.action!.run)}
          >
            {pending ? step.action.busy : step.action.label}
          </button>
        ) : null}
      </div>
    </section>
    {bounty.status === "funded" ? <section className="owner-controls" aria-label="Manage bounty">
      <strong>{owner ? "Your bounty" : "Owner controls"}</strong>
      <p>{late ? "The owner can cancel this unpaid bounty and reclaim the reward." : `The escrow locks the reward until ${formatDeadline(bounty.deadline)}. Cancellation and refund become available then if no solver has been paid.`}</p>
      {owner ? <>
        <button className="button secondary" disabled={pending || !late || !settlement?.escrowAddress} onClick={() => void run(refund)}>
          {pending ? "Confirming refund…" : refundHash ? "Check refund" : "Cancel & refund"}
        </button>
        {refundHash ? <p className="muted" style={{ overflowWrap: "anywhere" }}>Refund sent: {refundHash}. Checking confirmation does not send another transaction.</p> : null}
      </> : !wallet.address && !local ? <button className="button secondary" disabled={wallet.pending} onClick={() => void wallet.connect()}>Connect owner wallet</button> :
        <p className="muted">{local ? "Use the browser that created this local bounty." : "Connect the wallet that funded this bounty to manage it."}</p>}
    </section> : null}
    </>
  );

  function describe(): Step | null {
    const accepted = bounty.attempts.flatMap((attempt) =>
      attempt.submissions.filter((item) => item.verdict === "accepted").map((item) => ({ attempt, item })),
    )[0];
    const late = Date.parse(bounty.deadline) <= Date.now();

    switch (bounty.status) {
      case "funded": {
        if (late) {
          return {
            tone: "act",
            icon: "refund",
            title: "Deadline passed",
            line: "The owner can reclaim the unpaid reward below.",
          };
        }
        const best = bestSize(bounty);
        return {
          tone: "live",
          icon: "live",
          title: progressTitle(bounty.attempts),
          line: accepted ? "A submission passed verification. The reward is still in escrow." : best != null ? `Smallest submission: ${formatBytes(best)} B. Reward remains in escrow.` : `${reward} in escrow · specialists check automatically`,
        };
      }
      case "paid":
        return {
          tone: "done",
          icon: "paid",
          title: accepted ? `Paid to ${accepted.attempt.agentName}` : "Paid",
          line: accepted ? submissionLabel(bounty.verifier, "accepted", accepted.item.sizeBytes) : undefined,
        };
      case "refunded":
        return { tone: "quiet", icon: "refund", title: "Refunded", line: "The reward was returned to the owner’s wallet." };
    }
  }

  async function refund() {
    if (!settlement?.escrowAddress) {
      setError("Escrow isn't set up here.");
      return;
    }
    if (config?.mode === "memory" && bounty.rewardNetwork !== "hedera-testnet") {
      if (!token) {
        setError("Refund this local bounty from the browser that made it.");
        return;
      }
      props.onChange(await refundLocally(bounty.id, token));
      return;
    }
    if (!owner || !bounty.requesterAddress) throw new Error("Connect the wallet that funded this bounty.");
    let txHash = refundHash;
    if (!txHash) {
      // Check that recovery can be saved before asking the wallet to transact.
      localStorage.setItem(refundKey, "");
      txHash = await refundWithWallet({ escrow: settlement.escrowAddress, bountyId: bounty.id, network: bounty.rewardNetwork, requester: bounty.requesterAddress });
      setRefundHash(txHash);
      localStorage.setItem(refundKey, txHash);
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        props.onChange(await confirmRefund(bounty.id, txHash));
        localStorage.removeItem(refundKey);
        setRefundHash(null);
        return;
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 422) {
          localStorage.removeItem(refundKey); setRefundHash(null);
        }
        if (!(caught instanceof ApiError) || caught.status !== 425 || attempt === 19) throw caught;
        await new Promise((resolve) => window.setTimeout(resolve, 3000));
      }
    }
  }
}

export function bestSize(bounty: BountyDetail): number | null {
  if (bounty.verifier !== "compression") return null;
  const sizes = bounty.attempts.flatMap((attempt) => attempt.submissions.map((item) => item.sizeBytes));
  return sizes.length > 0 ? Math.min(...sizes) : null;
}
