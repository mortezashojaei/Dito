import { Icon } from "./Icons";

const tones = [
  "linear-gradient(150deg, #2a7a53, #0f3a26)",
  "linear-gradient(150deg, #3a74a6, #1b3f60)",
  "linear-gradient(150deg, #7458bd, #3e2a78)",
  "linear-gradient(150deg, #b9822f, #6f4513)",
  "linear-gradient(150deg, #2f8a8a, #134b4f)",
] as const;

export function AgentMark(props: { address: string }) {
  const n = Number.parseInt(props.address.slice(2, 6), 16);
  const tone = tones[n % tones.length] ?? tones[0];
  return (
    <span className="avatar" style={{ background: tone }} aria-hidden="true">
      <Icon name="agent" />
    </span>
  );
}
