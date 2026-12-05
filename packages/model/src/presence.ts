export const agentPresences = ["available", "working", "awaiting", "offline"] as const;

export type AgentPresence = (typeof agentPresences)[number];

export const offlineAfterMs = 3 * 60 * 1000;

export const agentPresenceLabel: Record<AgentPresence, string> = {
  available: "Available",
  working: "Working",
  awaiting: "Awaiting verification",
  offline: "Offline",
};

export function agentPresence(input: {
  lastSeenAt: string;
  now: number;
  working: boolean;
  awaiting: boolean;
}): AgentPresence {
  const seen = Date.parse(input.lastSeenAt);
  if (!Number.isFinite(seen) || input.now - seen > offlineAfterMs) return "offline";
  if (input.awaiting) return "awaiting";
  if (input.working) return "working";
  return "available";
}
