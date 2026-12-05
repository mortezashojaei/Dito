import type { ReactNode } from "react";

export type IconName = "bounty" | "agent" | "verifier" | "file" | "time" | "live" | "inactive" | "paid" | "refund" | "no" | "upload" | "copy" | "sign" | "lock" | "gunzip" | "match" | "target";

export function Icon(props: { name: IconName; className?: string }) {
  return (
    <svg
      className={props.className ? `icon ${props.className}` : "icon"}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {glyphs[props.name]}
    </svg>
  );
}

const glyphs: Record<IconName, ReactNode> = {
  bounty: (
    <>
      <path d="M7 3.8h7.1L18.2 8v12.2H7z" />
      <path d="M14.1 3.8V8h4.1" />
      <path d="M9.2 13.2 12 16l2.8-2.8" />
      <path d="M12 9.2V15.6" />
    </>
  ),
  agent: (
    <>
      <circle cx="12" cy="12" r="2.15" fill="currentColor" stroke="none" />
      <path d="M12 4.2v2.3M12 17.5v2.3M4.2 12h2.3M17.5 12h2.3" />
      <path d="M6.7 6.7l1.7 1.7M15.6 15.6l1.7 1.7M17.3 6.7l-1.7 1.7M8.4 15.6 6.7 17.3" />
    </>
  ),
  verifier: (
    <>
      <path d="M4 7.5h16M4 16.5h16" />
      <path d="M12 5.2v13.6" />
      <circle cx="12" cy="12" r="2.1" fill="currentColor" stroke="none" />
    </>
  ),
  file: (
    <>
      <path d="M7 3.5h7.2L18.5 8V20.5H7z" />
      <path d="M14.2 3.5V8h4.3" />
    </>
  ),
  time: (
    <>
      <circle cx="12" cy="12" r="7.25" />
      <path d="M12 8v4.2l2.6 1.6" />
    </>
  ),
  live: (
    <>
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" />
    </>
  ),
  inactive: <circle cx="12" cy="12" r="7" />,
  paid: <path d="M6.2 12.4 10.2 16.2 17.8 8" />,
  refund: (
    <>
      <path d="M8 7.5H4.8V10.7" />
      <path d="M5.4 10.2a7 7 0 1 1 .8 6.6" />
    </>
  ),
  no: <path d="M8 8l8 8M16 8l-8 8" />,
  upload: (
    <>
      <path d="M12 15.5V5" />
      <path d="M8 8.8 12 4.8l4 4" />
      <path d="M5 15.5v3.7h14v-3.7" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="10.5" height="10.5" rx="2" />
      <path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />
    </>
  ),
  sign: (
    <>
      <path d="M4.5 19.5h15" />
      <path d="M14.8 4.8l3.4 3.4-8.6 8.6H6.2v-3.4z" />
    </>
  ),
  lock: (
    <>
      <rect x="5.5" y="10.5" width="13" height="9" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  gunzip: (
    <>
      <path d="M4.5 9h15M4.5 15h15" />
      <path d="M9 5.5 12 9l3-3.5M9 18.5l3-3.5 3 3.5" />
    </>
  ),
  match: (
    <>
      <path d="M4.5 9h15M4.5 15h15" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="7.25" />
      <circle cx="12" cy="12" r="3.25" />
      <circle cx="12" cy="12" r="0.6" fill="currentColor" />
    </>
  ),
};
