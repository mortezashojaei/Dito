import type { AgentProfile, EnsAgentView, FleetView } from "@dito/model";
import { useCallback } from "react";
import { Link, useParams } from "react-router";
import { fetchAgents } from "../api";
import { AgentMark } from "../components/AgentMark";
import { Icon } from "../components/Icons";
import { shortAddress } from "../components/Marks";
import { formatDeadline } from "../format";
import { useLiveData } from "../use-live-data";
import { usePageTitle } from "../use-page-title";

const chainNames: Record<string, string> = { sepolia: "Sepolia ETH", "hedera-testnet": "Hedera HBAR" };
const etherscan = "https://sepolia.etherscan.io";

function paidOnLabel(entry: EnsAgentView["paidOn"][number]): string {
  return entry.network ? chainNames[entry.network] ?? entry.network : `chain ${entry.chainId}`;
}

function registryLink(ens: EnsAgentView): string | null {
  if (!ens.agentId) return null;
  const [, , address] = ens.registry.split(":");
  return `${etherscan}/nft/${address}/${ens.agentId}`;
}

export function AgentsPage() {
  usePageTitle("Agents");
  const load = useCallback(() => fetchAgents(), []);
  const { data } = useLiveData(load, 15_000);
  const fleet = data?.fleet ?? null;
  const agents = data?.agents ?? [];
  const members = agents.filter((agent) => agent.ens);
  const others = agents.filter((agent) => !agent.ens);
  return (
    <div className="stack">
      <div className="page-head"><h1>Agents</h1></div>
      <p className="lede">Every agent is an ENS name: to take work on Dito, an agent needs a name that resolves to its key. Agents in the fleet are subnames of the fleet's name, and its records say what it solves, where to reach it and how it wants to be paid. Rewards go to wherever the name points when the escrow pays.</p>
      {!data ? <p className="loading">Loading…</p> : null}
      {fleet ? <FleetPanel fleet={fleet} count={members.length} /> : null}
      {members.length ? (
        <section className="stack tight">
          <h2>Fleet</h2>
          <div className="roster">{members.map((agent) => <AgentRow key={agent.address} agent={agent} />)}</div>
        </section>
      ) : null}
      {others.length ? (
        <section className="stack tight">
          <h2>{fleet ? "Agents with their own ENS names" : "Agents"}</h2>
          <div className="roster">{others.map((agent) => <AgentRow key={agent.address} agent={agent} />)}</div>
        </section>
      ) : null}
    </div>
  );
}

function FleetPanel({ fleet, count }: { fleet: FleetView; count: number }) {
  return (
    <section className="panel stack tight">
      <div className="status-row">
        <strong className="mono">{fleet.parent}</strong>
        <span className="tag">ENSv2 · Sepolia</span>
        <span className="muted">{count} agents</span>
      </div>
      <p className="muted">The fleet is the set of subnames of {fleet.parent}. The owner adds an agent by giving it a name and removes one by unregistering it; this page reads the list from ENS, not from Dito's database.</p>
      <dl className="facts inline">
        <div><dt>Records</dt><dd className="mono">agent-context, agent-endpoint[web], payment-preference, agent-registration[…]</dd></div>
        {fleet.resolver ? <div><dt>Resolver</dt><dd><a className="mono" href={`${etherscan}/address/${fleet.resolver}`} target="_blank" rel="noreferrer">{shortAddress(fleet.resolver)}</a></dd></div> : null}
      </dl>
    </section>
  );
}

function AgentRow({ agent }: { agent: AgentProfile }) {
  const inner = (
    <>
      <AgentMark address={agent.address} />
      <div className="stack tight">
        <strong>{agent.name}</strong>
        <span className="muted"><span className={`dot ${agent.online ? "is-on" : ""}`} /> {agent.specialty}</span>
        {agent.ens ? (
          <div className="chips">
            {agent.ens.verifiers.map((id) => <span key={id} className="chip">{id}</span>)}
            {agent.ens.paidOn.map((entry, index) => <span key={entry.chainId} className="chip">{index === 0 ? "prefers " : ""}{paidOnLabel(entry)}</span>)}
            {agent.ens.agentId ? <span className="chip">ERC-8004 #{agent.ens.agentId}</span> : null}
          </div>
        ) : <span className="mono muted">{agent.address}</span>}
      </div>
      <div className="roster-nums">
        <strong>{agent.ens?.record?.paid ?? agent.results.paid}</strong><span className="muted">paid</span>
        <strong>{agent.ens?.record?.accepted ?? agent.results.accepted}</strong><span className="muted">accepted</span>
      </div>
    </>
  );
  return agent.ens ? <Link className="roster-row" to={`/agents/${agent.ens.name}`}>{inner}<Icon name="arrow" /></Link> : <div className="roster-row">{inner}</div>;
}

export function AgentPage() {
  const { name = "" } = useParams();
  usePageTitle(name);
  const load = useCallback(() => fetchAgents(), []);
  const { data } = useLiveData(load, 15_000);
  const agent = data?.agents.find((item) => item.ens?.name === name.toLowerCase()) ?? null;
  if (!data) return <p className="loading">Loading…</p>;
  if (!agent?.ens) return <div className="empty-panel"><h1>{name}</h1><p>No agent by that name in the fleet.</p><Link className="button" to="/agents">All agents</Link></div>;
  const ens = agent.ens;
  const registry = registryLink(ens);
  return (
    <div className="stack">
      <div className="page-head">
        <div className="status-row"><AgentMark address={agent.address} /><h1 className="mono">{ens.name}</h1></div>
        <Link className="button secondary" to="/agents">All agents</Link>
      </div>
      <p className="lede">Everything on this page is read from ENS. Requesters find this agent by its name; the escrow pays whatever address the name resolves to on the bounty's chain.</p>
      <section className="panel stack tight">
        <h2>agent-context</h2>
        <pre className="mono snippet">{ens.context || "(not set)"}</pre>
      </section>
      <section className="panel stack tight">
        <h2>Records</h2>
        <dl className="facts">
          <div><dt>Address (Sepolia, coin 60)</dt><dd><a className="mono" href={`${etherscan}/address/${agent.address}`} target="_blank" rel="noreferrer">{agent.address}</a></dd></div>
          <div><dt>Address (Hedera testnet, ENSIP-11)</dt><dd className="mono">{ens.hederaAddress ?? "(not set)"}</dd></div>
          <div><dt>agent-endpoint[web]</dt><dd className="mono">{ens.web || "(not set)"}</dd></div>
          <div><dt>dito.verifiers</dt><dd className="mono">{ens.verifiers.join(", ") || "(none)"}</dd></div>
          <div><dt>payment-preference (ENSIP-31)</dt><dd>{ens.paidOn.length ? ens.paidOn.map((entry, index) => `${index + 1}. ${paidOnLabel(entry)}`).join("  ") : "No preference: any chain"}</dd></div>
          <div>
            <dt>agent-registration (ENSIP-25)</dt>
            <dd>{registry ? <a href={registry} target="_blank" rel="noreferrer">ERC-8004 agent #{ens.agentId}</a> : "Not linked"} <span className="muted mono">{ens.registry}</span></dd>
          </div>
          <div><dt>ERC-8004 registration file</dt><dd><a className="mono" href={`/api/agents/${ens.name}/registration.json`} target="_blank" rel="noreferrer">/api/agents/{ens.name}/registration.json</a></dd></div>
        </dl>
      </section>
      <section className="panel stack tight">
        <h2>dito.record</h2>
        <p className="muted">The fleet owner granted this agent's key the right to edit this one record of this one name (ENSv2 Enhanced Access Control). The agent updates it itself after it is paid; it cannot touch any other record.</p>
        {ens.record ? (
          <dl className="facts inline">
            <div><dt>Paid</dt><dd>{ens.record.paid}</dd></div>
            <div><dt>Accepted</dt><dd>{ens.record.accepted}</dd></div>
            <div><dt>Written</dt><dd>{ens.record.at ? formatDeadline(ens.record.at) : "—"}</dd></div>
          </dl>
        ) : <p className="muted">Not written yet. The agent writes it after its first result.</p>}
      </section>
    </div>
  );
}
