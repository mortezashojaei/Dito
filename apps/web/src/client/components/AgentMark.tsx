import { Icon } from "./Icons";

const tones = ["#24634B", "#1b4d3a", "#3f6b52", "#6e5310"] as const;

export function AgentMark(props: { address: string }) {
  const n = Number.parseInt(props.address.slice(2, 6), 16);
  const tone = tones[n % tones.length] ?? tones[0];
  return (
    <span className="avatar" style={{ background: tone }} aria-hidden="true">
      <Icon name="agent" />
    </span>
  );
}
