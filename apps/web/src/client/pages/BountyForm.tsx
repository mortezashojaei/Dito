import {
  bountyVerifierInfo,
  bountyVerifiers,
  createBountySchema,
  fieldErrors,
  maxFileBytes,
  rewardNetworkInfo,
  rewardNetworks,
  type BountyInput,
  type BountyVerifier,
  type RewardNetwork,
} from "@dito/model";
import { compressGzipSearch, decodeBase64, encodeBase64 } from "@dito/verifier";
import { type DragEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ApiError, preparePayment, fetchPaymentSession, payAndPublish } from "../api";
import { Icon } from "../components/Icons";
import { TransactionLink } from "../components/TransactionLink";
import { Figures } from "../components/Marks";
import { saveOwnerToken } from "../owner-token";
import { deadlineToIso, formatBytes, formatDeadline, toDateTimeLocalValue } from "../format";
import { fundWithWallet, walletError } from "../wallet";
import { readPayment, savePayment, clearPayment, assertPaymentNetwork, type PendingPayment } from "../payment-session";
import { usePageTitle } from "../use-page-title";

type FormState = {
  title: string;
  titleTouched: boolean;
  rewardAmount: string;
  rewardNetwork: RewardNetwork;
  verifier: BountyVerifier;
  fileName: string;
  fileBase64: string;
  byteLength: number;
  targetBytes: string;
  deadline: string;
};

const titlePlaceholder: Record<BountyVerifier, string> = {
  compression: "Compress my file",
  swap: "Swap HBAR for SAUCE",
  hook: "Lower the hook's storage reads",
};
const deadlineChoices = [
  { label: "1 day", days: 1 },
  { label: "3 days", days: 3 },
  { label: "1 week", days: 7 },
  { label: "2 weeks", days: 14 },
];

export function BountyForm() {
  const navigate = useNavigate();
  const [state, setState] = useState<FormState>(emptyForm);
  const [gzipSize, setGzipSize] = useState<number | null>(null);
  const [fieldError, setFieldError] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRead = useRef(0);
  const [payment, setPayment] = useState<PendingPayment | null>(readPayment);
  const [progress, setProgress] = useState("");
  const [paymentFailed, setPaymentFailed] = useState(false);
  const [recoveryHash, setRecoveryHash] = useState("");
  const submitting = useRef(false);
  usePageTitle("New bounty · Dito");

  async function finishPayment(pending: PendingPayment) {
    // Always use the server's immutable terms, including after a reload.
    const session = await fetchPaymentSession(pending.session.id, pending.token);
    assertPaymentNetwork(session, pending.session.rewardNetwork);
    if (session.id !== pending.session.id) throw new Error("The checkout changed. No payment was sent.");
    let next = { ...pending, session };
    if (!session.completed && session.mode !== "memory" && !next.txHash) {
      if (Date.parse(session.deadline) <= Date.now()) {
        throw new Error("This checkout has expired. Cancel it and choose a new deadline, or confirm an existing payment below.");
      }
      setProgress(`Confirm payment on ${rewardNetworkInfo[session.rewardNetwork].name} in your wallet…`);
      const txHash = await fundWithWallet({ escrow: session.escrowAddress, bountyId: session.id,
        verifier: session.verifierAddress, rewardAmount: session.rewardAmount,
        deadline: session.deadline, network: session.rewardNetwork });
      next = { ...next, txHash };
      setPayment(next);
      if (!savePayment(next)) throw new Error(`Payment sent. Keep this transaction hash to recover it: ${txHash}`);
    }
    setProgress("Confirming payment and publishing…");
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const bounty = await payAndPublish(session.id, next.token, next.txHash);
        if (!saveOwnerToken(bounty.id, next.token)) {
          throw new Error("Your bounty is published, but this browser could not save its owner access. Enable browser storage and retry confirmation.");
        }
        clearPayment();
        setPayment(null);
        navigate(`/bounties/${bounty.id}`);
        return;
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 425 || attempt === 19) throw error;
        await new Promise((resolve) => window.setTimeout(resolve, 3000));
      }
    }
  }

  async function runPayment(pending: PendingPayment) {
    if (submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setFormError(null);
    setPaymentFailed(false);
    try {
      await finishPayment(pending);
    } catch (error) {
      setFormError(walletError(error));
      setPaymentFailed(error instanceof ApiError && error.status === 422);
    } finally {
      submitting.current = false;
      setSaving(false);
      setProgress("");
    }
  }

  useEffect(() => {
    const bytes = state.fileBase64 ? decodeBase64(state.fileBase64) : null;
    if (!bytes || state.verifier !== "compression") {
      setGzipSize(null);
      return;
    }
    let cancelled = false;
    void compressGzipSearch(bytes)
      .then((gzip) => {
        if (cancelled) return;
        setGzipSize(gzip.byteLength);
        // Default to a target the bundled agents can actually meet.
        setState((current) => (current.targetBytes ? current : { ...current, targetBytes: String(gzip.byteLength) }));
      })
      .catch(() => {
        if (!cancelled) setGzipSize(null);
      });
    return () => {
      cancelled = true;
    };
  }, [state.fileBase64, state.verifier]);

  function update<Key extends keyof FormState>(key: Key, value: FormState[Key]) {
    setState((current) => ({ ...current, [key]: value }));
    if (key === "rewardNetwork") {
      const incompatible = (state.verifier === "swap" && value !== "hedera-testnet") || (state.verifier === "hook" && value !== "sepolia");
      setFieldError((current) => ({ ...current, verifier: incompatible ? "Choose a verifier available on the selected network." : "" }));
    }
    if (fieldError[key]) setFieldError(({ [key]: _gone, ...rest }) => rest);
  }

  function chooseVerifier(kind: BountyVerifier) {
    fileRead.current++;
    setFieldError((current) => ({ ...current, verifier: "", rewardNetwork: "" }));
    setState((current) => ({
      ...current,
      verifier: kind,
      targetBytes: kind === current.verifier ? current.targetBytes : kind === "hook" ? "1" : kind === "compression" && gzipSize != null ? String(gzipSize) : "",
      title: current.titleTouched ? current.title : kind === "compression" && current.fileName ? `Compress ${current.fileName}` : titlePlaceholder[kind],
    }));
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    const version = ++fileRead.current;
    if (file.size === 0) {
      setFieldError((current) => ({ ...current, fileBase64: "That file is empty" }));
      return;
    }
    if (file.size > maxFileBytes) {
      setFieldError((current) => ({ ...current, fileBase64: `Max ${formatBytes(maxFileBytes / 1024)} KB. This one is ${formatBytes(Math.ceil(file.size / 1024))} KB.` }));
      return;
    }
    const name = fileNameOf(file.name);
    let bytes: Uint8Array;
    try { bytes = new Uint8Array(await file.arrayBuffer()); }
    catch { if (version === fileRead.current) setFieldError((current) => ({ ...current, fileBase64: "Couldn’t read this file. Please choose it again." })); return; }
    if (version !== fileRead.current) return;
    const encoded = encodeBase64(bytes);
    if (encoded !== state.fileBase64) setGzipSize(null);
    setFieldError(({ fileBase64: _a, fileName: _b, ...rest }) => rest);
    setState((current) => ({
      ...current,
      fileName: name,
      fileBase64: encoded,
      byteLength: bytes.byteLength,
      targetBytes: current.fileBase64 === encoded ? current.targetBytes : "",
      title: current.titleTouched && current.title.trim() ? current.title : `Compress ${name}`,
    }));
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragging(false);
    void handleFile(event.dataTransfer.files[0]);
  }

  function pickDeadline(days: number) {
    const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    date.setMinutes(0, 0, 0);
    update("deadline", toDateTimeLocalValue(date.toISOString()));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const parsed = createBountySchema.safeParse(toInput(state));
    if (!parsed.success) {
      setFieldError(fieldErrors(parsed.error));
      focusFirstInvalid();
      return;
    }
    submitting.current = true;
    setFieldError({});
    setFormError(null);
    setSaving(true);
    try {
      setProgress("Preparing payment…");
      const pending = await preparePayment(parsed.data);
      assertPaymentNetwork(pending.session, parsed.data.rewardNetwork);
      // Store recovery information before opening the wallet.
      if (!savePayment(pending)) throw new Error("Enable browser storage before paying so your payment can be recovered.");
      setPayment(pending);
      await finishPayment(pending);
    } catch (error) {
      if (error instanceof ApiError) setFieldError(error.fields);
      setFormError(walletError(error));
      setPaymentFailed(error instanceof ApiError && error.status === 422);
    } finally {
      submitting.current = false;
      setSaving(false);
      setProgress("");
    }
  }

  if (payment) {
    const session = payment.session;
    return <section className="stack checkout" aria-busy={saving}>
      <p className="crumb"><Link to="/">Bounties</Link> / Checkout</p>
      <h1>{payment.txHash ? "Confirming your bounty" : "Resume payment"}</h1>
      <div className="checkout-summary stack">
        <span className="category-tag">{rewardNetworkInfo[session.rewardNetwork].name}</span>
        <h2>{session.title}</h2>
        <div><span className="amount">{session.rewardAmount}</span><span className="unit">{rewardNetworkInfo[session.rewardNetwork].unit} reward + network fee</span></div>
        <p className="muted">Deadline: {formatDeadline(session.deadline)}. The reward stays in escrow until a verified result is paid, or you reclaim it after the deadline.</p>
      </div>
      {session.mode === "memory" ? <p>Local simulation: no real payment is sent.</p> : null}
      {payment.txHash ? <p>Payment sent. Retrying confirmation will not charge you again.</p> : null}
      {payment.txHash ? <p className="muted">Payment transaction: <TransactionLink hash={payment.txHash} network={session.rewardNetwork} local={session.mode === "memory"} /></p> : null}
      {formError ? <p className="form-error" role="alert">{formError}</p> : null}
      {saving ? <p className="loading" role="status">{progress}</p> : null}
      <button className="button" disabled={saving} onClick={() => void runPayment(payment)}>
        {saving ? progress : payment.txHash ? "Check payment & publish" : session.mode === "memory" ? "Simulate payment & publish" : `Pay & publish on ${rewardNetworkInfo[session.rewardNetwork].name}`}
      </button>
      {paymentFailed && !saving ? <button className="button secondary" onClick={() => {
        const retry = { session: payment.session, token: payment.token };
        savePayment(retry); setPayment(retry); setPaymentFailed(false); setFormError(null);
      }}>Try payment again</button> : null}
      {!payment.txHash && !saving ? <>
        <details className="recovery-panel"><summary>Already sent payment?</summary>
          <p className="muted">Paste the transaction hash from this network to check your payment without paying again.</p>
          <label htmlFor="payment-hash">Transaction hash</label>
          <input id="payment-hash" value={recoveryHash} onChange={(event) => setRecoveryHash(event.target.value.trim())} />
          <button className="button secondary" disabled={!/^0x[0-9a-fA-F]{64}$/.test(recoveryHash)} onClick={() => {
            const recovered = { ...payment, txHash: recoveryHash };
            savePayment(recovered); setPayment(recovered); void runPayment(recovered);
          }}>Confirm existing payment</button>
        </details>
        <button className="button secondary" onClick={() => { clearPayment(); setPayment(null); setFormError(null); }}>Cancel unpaid checkout</button>
      </> : null}
    </section>;
  }

  const target = Number(state.targetBytes);
  const targetBytes = Number.isInteger(target) && target > 0 ? target : null;
  const hasFile = state.byteLength > 0;
  const requiredNetwork = state.verifier === "swap" ? "hedera-testnet" : state.verifier === "hook" ? "sepolia" : null;
  const needsNetworkChange = requiredNetwork != null && requiredNetwork !== state.rewardNetwork;
  const unit = rewardNetworkInfo[state.rewardNetwork].unit;
  const presets = hasFile ? targetPresets(state.byteLength, gzipSize) : [];
  const difficulty = targetBytes != null && gzipSize != null ? (gzipSize <= targetBytes ? "easy" : "hard") : null;

  return (
    <form className="composer" onSubmit={handleSubmit} noValidate>
      <div className="composer-main">
        <div className="composer-head">
          <p className="crumb">
            <Link to="/">Bounties</Link>
          </p>
          <h1>Post a bounty</h1>
          <p className="lede">Set the task and reward. Payment publishes it for specialists to attempt.</p>
        </div>

        {formError ? (
          <p className="form-error" role="alert">
            {formError}
          </p>
        ) : null}

        <fieldset className="step" disabled={saving}>
          <legend><span className="step-num">1</span>Payment network</legend>
            <div className="field">
              <span className="label" id="network-label">
                Network
              </span>
              <div className="segmented" role="radiogroup" aria-labelledby="network-label">
                {rewardNetworks.map((network) => {
                  return (
                  <label key={network} className={state.rewardNetwork === network ? "is-on" : undefined}>
                    <input
                      type="radio"
                      name="rewardNetwork"
                      value={network}
                      checked={state.rewardNetwork === network}
                      onChange={() => update("rewardNetwork", network)}
                    />
                    {rewardNetworkInfo[network].name}
                  </label>
                  );
                })}
              </div>
            </div>
          <p className="muted">Use testnet funds on this network for the reward and transaction fee.</p>
          {fieldError.rewardNetwork ? <p className="field-error">{fieldError.rewardNetwork}</p> : null}
        </fieldset>

        <fieldset className="step" disabled={saving}>
          <legend>
            <span className="step-num">2</span>Task type
          </legend>
          {fieldError.verifier ? <p className="field-error">{fieldError.verifier}</p> : null}
          <div className="tiles" role="radiogroup" aria-label="Verifier">
            {bountyVerifiers.map((kind) => (
              <label key={kind} className={state.verifier === kind ? "tile is-on" : "tile"}>
                <input
                  type="radio"
                  name="verifier"
                  value={kind}
                  checked={state.verifier === kind}
                  onChange={() => chooseVerifier(kind)}
                />
                <span className="tile-icon">
                  <Icon name="verifier" />
                </span>
                <span className="tile-text">
                  <strong>{bountyVerifierInfo[kind].label}</strong>
                  <span>{bountyVerifierInfo[kind].line}</span>
                  {kind === "swap" ? <small>Hedera testnet only</small> : kind === "hook" ? <small>Sepolia only</small> : <small>Both networks</small>}
                </span>
                <Icon name="paid" className="tile-check" />
              </label>
            ))}
          </div>
          {needsNetworkChange && requiredNetwork ? (
            <div className="stack tight" role="status">
              <p>{bountyVerifierInfo[state.verifier].label} requires {rewardNetworkInfo[requiredNetwork].name}. Your payment network is still {rewardNetworkInfo[state.rewardNetwork].name}.</p>
              <button className="button secondary" type="button" onClick={() => update("rewardNetwork", requiredNetwork)}>
                Use {rewardNetworkInfo[requiredNetwork].name}
              </button>
            </div>
          ) : null}
        </fieldset>

        <fieldset className="step" disabled={saving}>
          <legend>
            <span className="step-num">3</span>
            {state.verifier === "swap" ? "The swap" : state.verifier === "hook" ? "Storage reads" : "File and target"}
          </legend>
          {state.verifier === "swap" ? (
            <p className="readout-line">An agent swaps 1 testnet HBAR for SAUCE on SaucerSwap and submits the transaction.</p>
          ) : null}
          {state.verifier === "hook" ? (
            <div className="dial">
              <div className="dial-row">
                <label htmlFor="targetBytes">Storage reads</label>
                <span className="suffixed">
                  <input
                    id="targetBytes"
                    name="targetBytes"
                    inputMode="numeric"
                    value={state.targetBytes}
                    aria-invalid={fieldError.targetBytes ? true : undefined}
                    onChange={(event) => update("targetBytes", event.target.value.replace(/[^\d]/g, ""))}
                  />
                </span>
              </div>
              <p className="readout-line">The hook must keep the fee cap and use at most this many storage reads.</p>
              {fieldError.targetBytes ? (
                <p className="field-error" role="alert">
                  {fieldError.targetBytes}
                </p>
              ) : null}
            </div>
          ) : null}
          {state.verifier === "compression" ? (
            <>

          <label
            className={`drop${dragging ? " is-drag" : ""}${hasFile ? " has-file" : ""}${fieldError.fileBase64 || fieldError.fileName ? " is-invalid" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            <input
              id="fileBase64"
              className="sr-only"
              type="file"
              aria-invalid={fieldError.fileBase64 || fieldError.fileName ? true : undefined}
              aria-describedby={fieldError.fileBase64 || fieldError.fileName ? "file-error" : undefined}
              onChange={(event) => {
                void handleFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
            {hasFile ? (
              <>
                <span className="drop-icon">
                  <Icon name="file" />
                </span>
                <span className="drop-text">
                  <strong>{state.fileName}</strong>
                  <span className="byte-nums">{formatBytes(state.byteLength)} B</span>
                </span>
                <span className="drop-swap">Replace</span>
              </>
            ) : (
              <>
                <span className="drop-icon">
                  <Icon name="upload" />
                </span>
                <span className="drop-text">
                  <strong>Drop a file or browse</strong>
                  <span>Up to {formatBytes(maxFileBytes / 1024)} KB</span>
                </span>
              </>
            )}
          </label>
          {fieldError.fileBase64 || fieldError.fileName ? (
            <p className="field-error" id="file-error" role="alert">
              {fieldError.fileBase64 ?? fieldError.fileName}
            </p>
          ) : null}

          <div className={hasFile ? "dial" : "dial is-idle"}>
            <div className="dial-row">
              <label htmlFor="targetBytes">Target</label>
              <span className="suffixed">
                <input
                  id="targetBytes"
                  name="targetBytes"
                  inputMode="numeric"
                  placeholder={gzipSize ? String(gzipSize) : "bytes"}
                  value={state.targetBytes}
                  aria-invalid={fieldError.targetBytes ? true : undefined}
                  aria-describedby={fieldError.targetBytes ? "target-error" : "target-readout"}
                  onChange={(event) => update("targetBytes", event.target.value.replace(/[^\d]/g, ""))}
                />
                <span>B</span>
              </span>
            </div>
            {hasFile ? (
              <>
                <div className="chips">
                  {presets.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className={targetBytes === preset.bytes ? "chip is-on" : "chip"}
                      onClick={() => update("targetBytes", String(preset.bytes))}
                    >
                      {preset.label}
                      <span className="byte-nums">{formatBytes(preset.bytes)}</span>
                    </button>
                  ))}
                </div>
                <div id="target-readout" className={`readout-line${difficulty ? ` is-${difficulty}` : ""}`} aria-live="polite">
                  <GzipNote byteLength={state.byteLength} gzipSize={gzipSize} targetBytes={targetBytes} />
                </div>
              </>
            ) : null}
            {fieldError.targetBytes ? (
              <p className="field-error" id="target-error" role="alert">
                {fieldError.targetBytes}
              </p>
            ) : null}
          </div>
            </>
          ) : null}
        </fieldset>

        <fieldset className="step" disabled={saving}>
          <legend>
            <span className="step-num">4</span>Reward and deadline
          </legend>
          <div className="field">
            <label htmlFor="title">Title</label>
            <input
              id="title"
              name="title"
              value={state.title}
              maxLength={120}
              placeholder={titlePlaceholder[state.verifier]}
              aria-invalid={fieldError.title ? true : undefined}
              onChange={(event) => setState((current) => ({ ...current, title: event.target.value, titleTouched: true }))}
            />
            {fieldError.title ? <p className="field-error">{fieldError.title}</p> : null}
          </div>

          <div className="pair">
            <div className="field">
              <label htmlFor="rewardAmount">Amount</label>
              <span className="suffixed is-wide">
                <input
                  id="rewardAmount"
                  name="rewardAmount"
                  value={state.rewardAmount}
                  inputMode="decimal"
                  placeholder="0.01"
                  aria-invalid={fieldError.rewardAmount ? true : undefined}
                  onChange={(event) => update("rewardAmount", event.target.value.replace(/[^\d.]/g, ""))}
                />
                <span>{unit}</span>
              </span>
              {fieldError.rewardAmount ? <p className="field-error">{fieldError.rewardAmount}</p> : null}
            </div>

          </div>

          <div className="field">
            <label htmlFor="deadline">Deadline</label>
            <div className="chips">
              {deadlineChoices.map((choice) => (
                <button key={choice.label} type="button" className="chip" onClick={() => pickDeadline(choice.days)}>
                  {choice.label}
                </button>
              ))}
            </div>
            <input
              id="deadline"
              name="deadline"
              type="datetime-local"
              value={state.deadline}
              aria-invalid={fieldError.deadline ? true : undefined}
              onChange={(event) => update("deadline", event.target.value)}
            />
            <p className="hint">Your local time ({Intl.DateTimeFormat().resolvedOptions().timeZone}). Refunds become available after this deadline if the bounty is unpaid.</p>
            {fieldError.deadline ? <p className="field-error">{fieldError.deadline}</p> : null}
          </div>
        </fieldset>
      </div>

      <aside className="composer-side" aria-label="Preview">
        <div className="preview-card">
          <span className="eyebrow">Review your bounty</span>
          <span className="category-tag">{rewardNetworkInfo[state.rewardNetwork].name}</span>
          <strong className={state.title.trim() ? undefined : "is-empty"}>{state.title.trim() || "Untitled"}</strong>
          {state.verifier === "compression" && hasFile && targetBytes ? (
            <>
              <span className="file-name">
                <Icon name="file" />
                {state.fileName}
              </span>
              <Figures
                compact
                items={[
                  { label: "File", bytes: state.byteLength },
                  { label: "At most", bytes: targetBytes },
                ]}
              />
            </>
          ) : (
            <span className="muted">{bountyVerifierInfo[state.verifier].line}</span>
          )}
          <span className="preview-reward">
            <span className="amount">{state.rewardAmount || "0"}</span>
            <span className="unit">{unit}</span>
          </span>
        </div>
        <button className="button is-block" type="submit" disabled={saving || needsNetworkChange}>
          {saving ? progress : `Pay & publish on ${rewardNetworkInfo[state.rewardNetwork].name}`}
        </button>
        {needsNetworkChange ? <p className="field-error">Choose the required payment network in step 2 to continue.</p> : null}
        <p className="side-note">
          <Icon name="lock" />
          Your wallet will ask you to confirm the reward plus a network fee. Published terms cannot be changed.
        </p>
      </aside>
    </form>
  );
}

function GzipNote(props: { byteLength: number; gzipSize: number | null; targetBytes: number | null }) {
  const { byteLength, gzipSize, targetBytes } = props;
  if (gzipSize == null) return null;
  const fits = targetBytes != null && gzipSize <= targetBytes;
  const under = targetBytes != null && gzipSize > targetBytes ? gzipSize - targetBytes : null;
  return (
    <>
      <Figures
        items={[
          { label: "File", bytes: byteLength },
          { label: "Gzip", bytes: gzipSize },
        ]}
      />
      {fits ? <span className="gzip-note">The Gzip search specialist can meet this target.</span> : null}
      {under != null ? <span className="gzip-note">{formatBytes(under)} B below the current Gzip search result. The bundled specialists may not meet this target; your reward could remain locked until the deadline.</span> : null}
    </>
  );
}

function targetPresets(byteLength: number, gzipSize: number | null): Array<{ label: string; bytes: number }> {
  if (gzipSize == null) return [];
  const list = [
    { label: "Match gzip", bytes: gzipSize },
    { label: "5% smaller", bytes: Math.floor(gzipSize * 0.95) },
    { label: "15% smaller", bytes: Math.floor(gzipSize * 0.85) },
  ];
  return list.filter((item) => item.bytes > 0 && item.bytes <= Math.max(byteLength, gzipSize));
}

function emptyForm(): FormState {
  const deadline = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  deadline.setMinutes(0, 0, 0);
  return {
    title: "",
    titleTouched: false,
    rewardAmount: "",
    rewardNetwork: "sepolia",
    verifier: "compression",
    fileName: "",
    fileBase64: "",
    byteLength: 0,
    targetBytes: "",
    deadline: toDateTimeLocalValue(deadline.toISOString()),
  };
}

function toInput(state: FormState): BountyInput {
  const target = state.targetBytes.trim();
  const input: BountyInput = {
    fileBase64: state.verifier === "compression" ? state.fileBase64 : "",
    title: state.title,
    rewardAmount: state.rewardAmount,
    rewardNetwork: state.rewardNetwork,
    verifier: state.verifier,
    fileName: state.verifier === "compression" ? state.fileName : "",
    targetBytes: state.verifier === "swap" ? 1 : target ? Number(target) : Number.NaN,
    deadline: deadlineToIso(state.deadline),
  };
  return input;
}

function fileNameOf(name: string): string {
  return name.split(/[/\\]/).pop()?.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 180) ?? "";
}

function focusFirstInvalid() {
  window.setTimeout(() => {
    document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  }, 0);
}
