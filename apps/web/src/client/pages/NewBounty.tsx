import type { AttestorView, CheckoutSession, ConfigView, VerifierView } from "@dito/model";
import { families, findBuiltin, type Family } from "@dito/verifiers";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ApiError, confirmCheckout, fetchAttestors, fetchConfig, fetchVerifiers, readCheckout, startCheckout } from "../api";
import { FieldInput } from "../components/FieldInput";
import { Icon } from "../components/Icons";
import { FamilyIcon, TrustBadge, shortAddress } from "../components/Marks";
import { deadlineToIso, toDateTimeLocalValue } from "../format";
import { saveOwnerToken } from "../owner-token";
import { usePageTitle } from "../use-page-title";
import { useWallet } from "../wallet-session";
import { fundWithWallet, walletError } from "../wallet";

const pendingKey = "dito.checkout";
type Pending = { session: CheckoutSession; token: string; txHash?: string };

function readPending(): Pending | null {
  try {
    return JSON.parse(localStorage.getItem(pendingKey) ?? "null") as Pending | null;
  } catch {
    return null;
  }
}
function writePending(value: Pending | null) {
  try {
    if (value) localStorage.setItem(pendingKey, JSON.stringify(value));
    else localStorage.removeItem(pendingKey);
  } catch {
    // Confirmation is idempotent, so losing this only loses the recovery shortcut.
  }
}

const familyOrder: Family[] = ["find-prove", "reproduce", "outcome", "code", "custom"];

export function NewBounty() {
  usePageTitle("Post a bounty");
  const [search, setSearch] = useSearchParams();
  const [verifiers, setVerifiers] = useState<VerifierView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetchVerifiers().then(setVerifiers, () => setError("Couldn't load the verifiers."));
  }, []);
  const selected = verifiers?.find((item) => item.id === search.get("verifier")) ?? null;

  if (error) return <div className="error-state"><h1>{error}</h1></div>;
  if (!verifiers) return <p className="loading">Loading verifiers…</p>;
  if (!selected) return <VerifierPicker verifiers={verifiers} onPick={(id) => setSearch({ verifier: id })} />;
  return <BountyComposer key={selected.id} verifier={selected} onBack={() => setSearch({})} />;
}

function VerifierPicker(props: { verifiers: VerifierView[]; onPick: (id: string) => void }) {
  return (
    <div className="stack">
      <p className="crumb"><Link to="/">Bounties</Link></p>
      <div className="page-head"><h1>What should the work prove?</h1></div>
      <p className="lede">Every bounty starts from a verifier: the exact rule that decides whether a solution earns the reward. Pick one, then set it up for your problem.</p>
      {familyOrder.map((family) => {
        const items = props.verifiers.filter((item) => item.family === family);
        if (!items.length) return null;
        return (
          <section key={family} className="stack tight">
            <div className="section-head"><h2>{families[family].title}</h2><p className="muted">{families[family].line}</p></div>
            <div className="vgrid">
              {items.map((item) => (
                <button key={item.id} type="button" className="vcard" onClick={() => props.onPick(item.id)}>
                  <span className="vcard-top"><FamilyIcon family={item.family} /><TrustBadge runtime={item.runtime} /></span>
                  <strong>{item.title}</strong>
                  <span className="muted">{item.tagline}</span>
                  <span className="vcard-meta">{item.modes.includes("best") ? "First valid or best score" : "First valid proof"}{item.author ? ` · by ${shortAddress(item.author)}` : ""}</span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
      <p className="side-note"><Icon name="verifier" />Need a rule that isn't here? <Link to="/verifiers#publish">Publish your own verifier</Link> as WebAssembly; it appears in this list for everyone.</p>
    </div>
  );
}

function initialParams(verifier: VerifierView): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const field of verifier.fields) {
    if (field.kind === "select") params[field.key] = field.options?.[0]?.value ?? "";
    else if (field.kind === "multiselect") params[field.key] = (field.options ?? []).filter((option) => option.value !== "wasm").map((option) => option.value);
    else if (field.kind === "files" || field.kind === "file") params[field.key] = [];
    else params[field.key] = "";
  }
  return params;
}

function BountyComposer(props: { verifier: VerifierView; onBack: () => void }) {
  const { verifier } = props;
  const navigate = useNavigate();
  const wallet = useWallet();
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [attestors, setAttestors] = useState<AttestorView[]>([]);
  const [params, setParams] = useState<Record<string, unknown>>(() => initialParams(verifier));
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [network, setNetwork] = useState<"sepolia" | "hedera-testnet">("sepolia");
  const [reward, setReward] = useState("0.01");
  const [deadline, setDeadline] = useState(() => toDateTimeLocalValue(new Date(Date.now() + 2 * 86_400_000).toISOString()));
  const [mode, setMode] = useState(verifier.modes[0]!);
  const [revealMinutes, setRevealMinutes] = useState("60");
  const [commitRequired, setCommitRequired] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const [threshold, setThreshold] = useState(1);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(() => readPending());

  useEffect(() => {
    void fetchConfig().then(setConfig);
    if (verifier.runtime === "attested") {
      void fetchAttestors().then((list) => {
        setAttestors(list);
        const online = list.filter((item) => item.online).map((item) => item.address);
        const initial = online.length ? online : list.map((item) => item.address);
        setChosen(initial);
        setThreshold(initial.length <= 2 ? Math.max(1, initial.length) : Math.floor(initial.length / 2) + 1);
      });
    }
  }, [verifier]);

  const definition = useMemo(() => findBuiltin(verifier.id), [verifier.id]);
  const networkConfig = config?.networks.find((item) => item.network === network) ?? null;

  function applyPreset(id: string) {
    const preset = definition?.presets?.find((item) => item.id === id);
    if (!preset) return;
    const values = preset.params({ network: config?.chainMode === "memory" ? "memory" : network, deployment: networkConfig?.deployment ?? null, requester: wallet.address });
    setParams((current) => ({ ...current, ...values }));
    if (!title) setTitle(preset.title);
  }

  async function finish(session: CheckoutSession, token: string, txHash?: string) {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      try {
        const bounty = await confirmCheckout(session.id, token, txHash);
        saveOwnerToken(bounty.id, token);
        writePending(null);
        navigate(`/bounties/${bounty.id}`);
        return;
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 425) {
          setStatus("Waiting for the funding transaction to land…");
          await new Promise((resolve) => setTimeout(resolve, 4000));
          continue;
        }
        throw caught;
      }
    }
    throw new Error("The funding transaction has not landed yet. Use Resume below in a minute.");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    setFields({});
    try {
      setStatus("Fixing the terms…");
      const { session, token } = await startCheckout({
        title,
        description,
        verifierId: verifier.id,
        params,
        network,
        rewardAmount: reward,
        deadline: deadlineToIso(deadline),
        mode,
        revealWindow: Math.round(Number(revealMinutes || "0") * 60),
        commitRequired: verifier.runtime === "onchain" ? commitRequired : undefined,
        attestors: verifier.runtime === "attested" ? chosen : undefined,
        threshold: verifier.runtime === "attested" ? threshold : undefined,
      });
      writePending({ session, token });
      setPending({ session, token });
      if (session.chainMode === "memory") {
        setStatus("Funding the local escrow…");
        await finish(session, token);
        return;
      }
      setStatus("Confirm the payment in your wallet…");
      const txHash = await fundWithWallet(session);
      writePending({ session, token, txHash });
      setStatus("Waiting for the escrow…");
      await finish(session, token, txHash);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setFields(caught.fields);
        setFailure(caught.message);
      } else setFailure(walletError(caught));
      setStatus(null);
    } finally {
      setBusy(false);
    }
  }

  async function resume() {
    if (!pending) return;
    setBusy(true);
    setFailure(null);
    try {
      const session = await readCheckout(pending.session.id, pending.token);
      if (session.completed) {
        writePending(null);
        navigate(`/bounties/${session.bountyId}`);
        return;
      }
      await finish(session, pending.token, pending.txHash);
    } catch (caught) {
      setFailure(caught instanceof Error ? caught.message : "Could not resume.");
    } finally {
      setBusy(false);
    }
  }

  const paramError = (key: string) => fields[`params.${key}`];
  const unit = networkConfig?.unit ?? "";

  return (
    <form className="compose stack" onSubmit={(event) => void submit(event)} noValidate>
      <p className="crumb"><a href="#" onClick={(event) => { event.preventDefault(); props.onBack(); }}>All verifiers</a></p>
      <div className="composer-hero">
        <FamilyIcon family={verifier.family} />
        <div>
          <p className="eyebrow">{families[verifier.family].title}</p>
          <h1>{verifier.title}</h1>
          <p className="lede">{verifier.description}</p>
        </div>
        <TrustBadge runtime={verifier.runtime} attestors={verifier.runtime === "attested" ? chosen.length : null} threshold={threshold} />
      </div>

      <div className="composer-grid">
        <div className="stack">
          <section className="panel stack">
            <div className="section-head"><h2>Your problem</h2>{definition?.presets?.length ? <span className="muted">Start from an example</span> : null}</div>
            {definition?.presets?.length ? (
              <div className="chips">
                {definition.presets.map((preset) => (
                  <button key={preset.id} type="button" className="chip" onClick={() => applyPreset(preset.id)} title={preset.note}>
                    <Icon name="spark" />
                    {preset.title}
                  </button>
                ))}
              </div>
            ) : null}
            {verifier.fields.map((field) => (
              <FieldInput key={field.key} field={field} value={params[field.key]} error={paramError(field.key)} onChange={(value) => setParams((current) => ({ ...current, [field.key]: value }))} />
            ))}
            {paramError("_") ? <p className="field-error">{paramError("_")}</p> : null}
          </section>

          <section className="panel stack">
            <h2>How it is won</h2>
            {verifier.modes.length > 1 ? (
              <div className="segmented" role="radiogroup" aria-label="Winning rule">
                {verifier.modes.map((item) => (
                  <label key={item} className={mode === item ? "is-on" : undefined}>
                    <input type="radio" name="mode" checked={mode === item} onChange={() => setMode(item)} />
                    {item === "first" ? "First valid proof" : `Best ${verifier.scoreLabel}`}
                  </label>
                ))}
              </div>
            ) : (
              <p className="muted">The first valid proof is paid immediately.</p>
            )}
            {mode === "best" ? <p className="hint">Proofs compete until the deadline; lower {verifier.scoreLabel} wins. After the reveal window anyone can trigger the payout.</p> : null}
            <div className="pair">
              <div className="field">
                <label htmlFor="deadline">Deadline</label>
                <input id="deadline" type="datetime-local" value={deadline} onChange={(event) => setDeadline(event.target.value)} />
                {fields.deadline ? <p className="field-error">{fields.deadline}</p> : null}
              </div>
              <div className="field">
                <label htmlFor="reveal">{mode === "best" && commitRequired && verifier.runtime === "onchain" ? "Reveal window (minutes)" : "Grace period (minutes)"}</label>
                <input id="reveal" inputMode="numeric" value={revealMinutes} onChange={(event) => setRevealMinutes(event.target.value)} />
                <p className="hint">{verifier.runtime === "attested" ? "Time for attestors to finish checking work sent near the deadline." : "Time after the deadline to reveal committed proofs."}</p>
              </div>
            </div>
            {verifier.runtime === "onchain" ? (
              <label className="check-row">
                <input type="checkbox" checked={commitRequired} onChange={(event) => setCommitRequired(event.target.checked)} />
                <span>
                  <strong>Commit before reveal</strong>
                  <span className="hint">Solvers first commit a hash of their answer, then reveal it in a later block, so nobody can copy a proof from the mempool.</span>
                </span>
              </label>
            ) : null}
          </section>

          {verifier.runtime === "attested" ? (
            <section className="panel stack">
              <h2>Who checks the work</h2>
              <p className="hint">Each attestor independently runs <span className="mono">{verifier.module}</span> on every submission and signs its verdict. The escrow pays only when your threshold agree. The set is fixed in the bounty's spec hash.</p>
              {attestors.length === 0 ? <p className="field-error">No attestors are registered yet. Run one with <span className="mono">pnpm attestor</span>.</p> : null}
              <ul className="attestor-pick">
                {attestors.map((item) => {
                  const on = chosen.includes(item.address);
                  return (
                    <li key={item.address}>
                      <label className="check-row">
                        <input type="checkbox" checked={on} onChange={() => setChosen((current) => (on ? current.filter((address) => address !== item.address) : [...current, item.address]))} />
                        <span>
                          <strong>{item.name}</strong>
                          <span className="hint">
                            <span className={`dot ${item.online ? "is-on" : ""}`} /> {item.online ? "Online" : "Offline"} · {item.operator} · <span className="mono">{shortAddress(item.address)}</span>
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              {chosen.length ? (
                <div className="field narrow">
                  <label htmlFor="threshold">Signatures required</label>
                  <select id="threshold" value={threshold} onChange={(event) => setThreshold(Number(event.target.value))}>
                    {chosen.map((_, index) => (
                      <option key={index} value={index + 1}>{`${index + 1} of ${chosen.length}`}</option>
                    ))}
                  </select>
                  {fields.attestors || fields.threshold ? <p className="field-error">{fields.attestors ?? fields.threshold}</p> : null}
                </div>
              ) : null}
            </section>
          ) : null}

          <section className="panel stack">
            <h2>Listing</h2>
            <div className="field">
              <label htmlFor="title">Title</label>
              <input id="title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="What you need, in a few words" />
              {fields.title ? <p className="field-error">{fields.title}</p> : null}
            </div>
            <div className="field">
              <label htmlFor="description">Context <span className="muted">· optional</span></label>
              <textarea id="description" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Why it matters, or anything a solver should know. The verifier, not this text, decides the payout." />
            </div>
          </section>
        </div>

        <aside className="composer-side">
          <div className="preview-card">
            <p className="eyebrow">Reward</p>
            <div className="segmented" role="radiogroup" aria-label="Network">
              {(["sepolia", "hedera-testnet"] as const).map((item) => (
                <label key={item} className={network === item ? "is-on" : undefined}>
                  <input type="radio" name="network" checked={network === item} onChange={() => setNetwork(item)} />
                  {item === "sepolia" ? "Sepolia" : "Hedera"}
                </label>
              ))}
            </div>
            <div className="field">
              <label htmlFor="reward">Amount ({unit || "testnet coin"})</label>
              <input id="reward" inputMode="decimal" value={reward} onChange={(event) => setReward(event.target.value)} />
              {fields.rewardAmount ? <p className="field-error">{fields.rewardAmount}</p> : null}
            </div>
            {networkConfig && !networkConfig.ready ? <p className="field-error">Dito's contracts are not deployed on {networkConfig.name} yet.</p> : null}
            <button className="button is-block" disabled={busy || (networkConfig ? !networkConfig.ready : false)}>
              {busy ? status ?? "Working…" : config?.chainMode === "memory" ? "Publish (local escrow)" : "Fund escrow & publish"}
            </button>
            {failure ? <p className="form-error" role="alert">{failure}</p> : null}
            <p className="side-note"><Icon name="lock" />The reward goes straight into the escrow contract. Nobody, including Dito, can move it except by the verifier's rule or your refund after the deadline.</p>
          </div>
          {pending && !busy ? (
            <div className="recovery-panel">
              <p><strong>Unfinished checkout:</strong> {pending.session.title}</p>
              <div className="next-actions">
                <button type="button" className="button secondary is-small" onClick={() => void resume()}>Resume</button>
                <button type="button" className="link-button" onClick={() => { writePending(null); setPending(null); }}>Forget it</button>
              </div>
            </div>
          ) : null}
        </aside>
      </div>
    </form>
  );
}
