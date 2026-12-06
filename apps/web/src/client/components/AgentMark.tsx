import { useState } from "react";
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

/** The ENS avatar when the name has one a browser can load, otherwise the generated mark. */
export function AgentAvatar(props: { address: string; avatar: string | null | undefined; name: string }) {
  const [broken, setBroken] = useState(false);
  if (!props.avatar || broken) return <AgentMark address={props.address} />;
  return <img className="avatar is-image" src={props.avatar} alt={`${props.name} avatar`} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />;
}
