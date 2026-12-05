import { Icon } from "./Icons";

const tones = ["#1b7f4e", "#14653e", "#3d6b8a", "#6b5b3a"] as const;

export function AgentMark(props: { address: string }) {
  const n = Number.parseInt(props.address.slice(2, 6), 16);
  const tone = tones[n % tones.length] ?? tones[0];
  return (
    <span className="avatar" style={{ background: tone }} aria-hidden="true">
      <Icon name="agent" />
    </span>
  );
}
