import type { BountyStatus, SubmissionVerdict } from "@dito/model";
import { formatBytes } from "../format";
import { Icon, type IconName } from "./Icons";

const statusLabel: Record<BountyStatus, string> = {
  draft: "Draft",
  published: "Open",
  funded: "Live",
  paid: "Paid",
  refunded: "Refunded",
};

const statusIcon: Record<BountyStatus, IconName> = {
  draft: "draft",
  published: "live",
  funded: "live",
  paid: "paid",
  refunded: "refund",
};

export function StatusMark(props: { status: BountyStatus }) {
  return (
    <p className={`status is-${props.status}`}>
      <Icon name={statusIcon[props.status]} />
      {statusLabel[props.status]}
    </p>
  );
}

export type Figure = { label: string; bytes: number; tone?: "pass" };

/** Label and value on one line. */
export function Figures(props: { items: Figure[]; compact?: boolean }) {
  return (
    <dl className={props.compact ? "figures is-compact" : "figures"}>
      {props.items.map((item) => (
        <div key={item.label} className={item.tone ? `is-${item.tone}` : undefined}>
          <dt>{item.label}</dt>
          <dd>
            {formatBytes(item.bytes)}
            <span>B</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Recent verdicts as a strip of beads, newest on the right. */
export function VerdictStrip(props: { verdicts: SubmissionVerdict[]; size?: "sm" | "lg" }) {
  const accepted = props.verdicts.filter((verdict) => verdict === "accepted").length;
  return (
    <span
      className={`strip${props.size === "lg" ? " is-lg" : ""}`}
      role="img"
      aria-label={`${props.verdicts.length} recent checks, ${accepted} accepted`}
    >
      {props.verdicts.map((verdict, index) => (
        <span key={index} className={`bead is-${verdict}`} style={{ animationDelay: `${index * 30}ms` }} />
      ))}
    </span>
  );
}

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}
