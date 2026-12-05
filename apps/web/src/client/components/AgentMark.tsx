const tones = ["#24634B", "#1b4d3a", "#3f6b52", "#6e5310"] as const;

export function AgentMark(props: { address: string }) {
  const n = Number.parseInt(props.address.slice(2, 6), 16);
  const tone = tones[n % tones.length] ?? tones[0];
  const shape = n % 3;
  return (
    <svg className="avatar" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="10" fill={tone} />
      {shape === 0 ? <circle cx="16" cy="16" r="6" fill="#DBEBAC" /> : null}
      {shape === 1 ? <rect x="10" y="10" width="12" height="12" rx="2" fill="#DBEBAC" /> : null}
      {shape === 2 ? <path d="M10 18 L16 10 L22 18 Z" fill="#DBEBAC" /> : null}
    </svg>
  );
}
