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

export type BarTick = { bytes: number; verdict: SubmissionVerdict; label: string };

/**
 * The file drawn to scale. Solid is what may stay, hatched is what must go,
 * the ink tick is the target, lime ticks are gzip sizes or submissions.
 */
export function SizeBar(props: {
  byteLength: number;
  targetBytes: number | null;
  gzipBytes?: number | null;
  ticks?: BarTick[];
  scale?: boolean;
  /** Zoom the bar to this many bytes; the file runs off the right edge. */
  max?: number;
}) {
  const gzip = props.gzipBytes ?? null;
  const target = props.targetBytes != null && props.targetBytes > 0 ? props.targetBytes : null;
  const ticks = props.ticks ?? [];
  const max = props.max ?? Math.max(props.byteLength, target ?? 0, gzip ?? 0, ...ticks.map((tick) => tick.bytes), 1);
  const pct = (value: number) => Math.min((value / max) * 100, 100);
  const clipped = props.byteLength > max;
  const filePct = pct(props.byteLength);
  const targetPct = target == null ? null : pct(target);
  const keepPct = targetPct == null ? filePct : Math.min(filePct, targetPct);
  const cutPct = Math.max(filePct - keepPct, 0);

  return (
    <div className={props.scale ? "ruler-wrap has-scale" : "ruler-wrap"}>
      <div className="ruler" aria-hidden="true">
        <span className="ruler-file" style={{ width: `${filePct}%` }} />
        <span className="ruler-keep" style={{ width: `${keepPct}%` }} />
        {cutPct > 0 ? <span className="ruler-cut" style={{ left: `${keepPct}%`, width: `${cutPct}%` }} /> : null}
        {targetPct != null ? <span className="ruler-target" style={{ left: `${targetPct}%` }} /> : null}
        {gzip != null ? (
          <span className={`ruler-gzip${target != null && gzip > target ? " is-over" : ""}`} style={{ left: `${pct(gzip)}%` }} />
        ) : null}
        {ticks.map((tick, index) => (
          <span
            key={`${tick.label}-${index}`}
            className={`ruler-tick is-${tick.verdict}`}
            style={{ left: `clamp(4px, ${pct(tick.bytes)}%, calc(100% - 4px))`, animationDelay: `${index * 90}ms` }}
            title={`${tick.label}: ${formatBytes(tick.bytes)} B`}
          />
        ))}
      </div>
      {props.scale ? (
        <div className="ruler-scale" aria-hidden="true">
          {targetPct != null ? (
            <span className="scale-target" style={{ left: `${targetPct}%` }}>
              ≤ {formatBytes(target ?? 0)} B
            </span>
          ) : null}
          {gzip != null ? (
            <span className="scale-gzip" style={{ left: `${pct(gzip)}%` }}>
              gzip {formatBytes(gzip)}
            </span>
          ) : null}
          {clipped ? <span className="scale-file">file {formatBytes(props.byteLength)} B →</span> : null}
        </div>
      ) : null}
    </div>
  );
}

export function ByteLine(props: { fileName?: string; byteLength: number; targetBytes: number }) {
  return (
    <p className="byte-line">
      {props.fileName ? (
        <span className="file-name">
          <Icon name="file" />
          {props.fileName}
        </span>
      ) : null}
      <span className="byte-nums">
        {formatBytes(props.byteLength)} B<span aria-hidden="true"> → </span>
        <span className="sr-only"> down to </span>≤ {formatBytes(props.targetBytes)} B
      </span>
    </p>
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
