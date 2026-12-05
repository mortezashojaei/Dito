import type { BountyVerifier } from "@dito/model";
import { Icon, type IconName } from "./Icons";

const taskIcon: Record<BountyVerifier, IconName> = { compression: "compress", swap: "swap", hook: "hook" };

/** A tinted square that names the kind of work at a glance. */
export function TaskIcon(props: { kind: BountyVerifier; size?: "sm" | "md" }) {
  return (
    <span className={`task-icon is-${props.kind}${props.size === "sm" ? " is-sm" : ""}`} aria-hidden="true">
      <Icon name={taskIcon[props.kind]} />
    </span>
  );
}
