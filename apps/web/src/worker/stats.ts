import type { Network } from "@dito/chain";
import type { StatsView } from "@dito/model";
import type { Context } from "hono";
import { formatUnits, parseUnits } from "viem";
import type { Env } from "./env";
import { listAgents } from "./store";

/** The market at a glance: what is in escrow, who is working, and what just happened. */
export async function stats(c: Context<{ Bindings: Env }>): Promise<Response> {
  const db = c.env.DB;
  const [open, paid, agents, recent] = await Promise.all([
    db.prepare("SELECT network, reward_amount FROM bounties WHERE status = 'open'").all<{ network: Network; reward_amount: string }>(),
    db.prepare("SELECT COUNT(*) AS count FROM bounties WHERE status = 'paid'").first<{ count: number }>(),
    listAgents(db),
    db
      .prepare(
        `SELECT e.bounty_id, e.kind, e.summary, e.tx_hash, e.created_at, b.title, b.network
         FROM events e JOIN bounties b ON b.id = e.bounty_id
         WHERE e.kind IN ('funded', 'paid', 'accepted') OR (e.kind = 'verdict' AND e.summary LIKE '% rejected %')
         ORDER BY e.created_at DESC LIMIT 8`,
      )
      .all<{ bounty_id: string; kind: StatsView["recent"][number]["kind"]; summary: string; tx_hash: string | null; created_at: string; title: string; network: Network }>(),
  ]);
  const totals = new Map<Network, bigint>();
  for (const row of open.results) {
    try {
      totals.set(row.network, (totals.get(row.network) ?? 0n) + parseUnits(row.reward_amount, 18));
    } catch {
      // An amount that does not parse is left out of the total rather than breaking the page.
    }
  }
  const view: StatsView = {
    open: open.results.length,
    paid: paid?.count ?? 0,
    inEscrow: [...totals].map(([network, amount]) => ({ network, amount: formatUnits(amount, 18) })),
    agentsOnline: agents.filter((agent) => agent.online).length,
    recent: recent.results.map((row) => ({ bountyId: row.bounty_id, title: row.title, kind: row.kind, summary: row.summary, txHash: row.tx_hash, network: row.network, createdAt: row.created_at })),
  };
  return c.json(view);
}
