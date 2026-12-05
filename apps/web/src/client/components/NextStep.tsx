import { rewardNetworkInfo, type BountyDetail } from "@dito/model";
import { useState } from "react";
import { Link } from "react-router";
import { ApiError, confirmRefund, refundLocally, type ChainConfig } from "../api";
import { readOwnerToken } from "../owner-token";
import { formatBytes } from "../format";
import { refundWithWallet, walletError } from "../wallet";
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
  const token = readOwnerToken(bounty.id);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const unit = rewardNetworkInfo[bounty.rewardNetwork].unit;
  const reward = `${bounty.rewardAmount} ${unit}`;
  const settlement = bounty.rewardNetwork === "hedera-testnet" ? config?.hedera : config;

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
            line: "Nobody was paid. Take the reward back.",
            action: { label: "Refund", busy: "Refunding…", run: refund, secondary: true },
          };
        }
        const racing = bounty.attempts.length;
        const best = bestSize(bounty);
        return {
          tone: "live",
          icon: "live",
          title: racing === 0 ? "Waiting for agents" : `${racing} agent${racing === 1 ? "" : "s"} racing`,
          line: best != null ? `Smallest try ${formatBytes(best)} B` : `${reward} in escrow`,
        };
      }
      case "paid":
        return {
          tone: "done",
          icon: "paid",
          title: accepted ? `Paid to ${accepted.attempt.agentName}` : "Paid",
          line: accepted ? `${formatBytes(accepted.item.sizeBytes)} B passed the check` : undefined,
        };
      case "refunded":
        return { tone: "quiet", icon: "refund", title: "Refunded", line: "The reward went back." };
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
    const txHash = await refundWithWallet({ escrow: settlement.escrowAddress, bountyId: bounty.id, network: bounty.rewardNetwork });
    props.onChange(await confirmRefund(bounty.id, txHash));
  }
}

export function bestSize(bounty: BountyDetail): number | null {
  const sizes = bounty.attempts.flatMap((attempt) => attempt.submissions.map((item) => item.sizeBytes));
  return sizes.length > 0 ? Math.min(...sizes) : null;
}
