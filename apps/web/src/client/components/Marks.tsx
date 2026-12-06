import type { BountyStatus, SubmissionStatus } from "@dito/model";
import type { Family, Runtime } from "@dito/verifiers";
import { Icon, type IconName } from "./Icons";

const statusLabel: Record<BountyStatus, string> = { open: "Open", paid: "Paid", refunded: "Refunded" };
const statusIcon: Record<BountyStatus, IconName> = { open: "live", paid: "paid", refunded: "refund" };

export function StatusMark(props: { status: BountyStatus }) {
  return (
    <p className={`status is-${props.status === "open" ? "funded" : props.status}`}>
      <Icon name={statusIcon[props.status]} />
      {statusLabel[props.status]}
    </p>
  );
}

const submissionLabel: Record<SubmissionStatus, string> = {
  pending: "With attestors",
  accepted: "Accepted",
  rejected: "Rejected",
  best: "Leading",
  paid: "Paid",
  outbid: "Outbid",
};

export function SubmissionMark(props: { status: SubmissionStatus }) {
  return <span className={`sub-mark is-${props.status}`}>{submissionLabel[props.status]}</span>;
}

const familyIcon: Record<Family, IconName> = { "find-prove": "spark", reproduce: "compress", outcome: "swap", code: "hook", custom: "verifier" };

export function FamilyIcon(props: { family: Family; size?: "sm" | "md" }) {
  return (
    <span className={`family-icon is-${props.family}${props.size === "sm" ? " is-sm" : ""}`} aria-hidden="true">
      <Icon name={familyIcon[props.family]} />
    </span>
  );
}

/** Who decides the payout, in one glance. */
export function TrustBadge(props: { runtime: Runtime; attestors?: number | null; threshold?: number | null }) {
  if (props.runtime === "onchain") {
    return (
      <span className="trust-badge is-onchain" title="The escrow calls the checker contract itself. No key or server can approve or block a payout.">
        <Icon name="lock" />
        Trustless
      </span>
    );
  }
  return (
    <span className="trust-badge is-attested" title="Independent attestors re-run the verifier and sign. Escrow pays when enough agree.">
      <Icon name="sign" />
      {props.attestors ? `${props.threshold}-of-${props.attestors} attestors` : "m-of-n attestors"}
    </span>
  );
}

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}
