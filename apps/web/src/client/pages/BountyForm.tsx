import {
  bountyVerifierInfo,
  bountyVerifiers,
  createBountySchema,
  fieldErrors,
  maxFileBytes,
  rewardNetworkInfo,
  rewardNetworks,
  updateBountySchema,
  type Bounty,
  type BountyDraftInput,
  type BountyUpdateInput,
  type BountyVerifier,
  type RewardNetwork,
} from "@dito/model";
import { compressGzip, decodeBase64, encodeBase64 } from "@dito/verifier";
import { type DragEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, createBounty, fetchBounty, fetchBountyFile, updateBounty } from "../api";
import { Icon } from "../components/Icons";
import { Figures, StatusMark } from "../components/Marks";
import { readEditToken, saveEditToken } from "../edit-token";
import { deadlineToIso, formatBytes, toDateTimeLocalValue } from "../format";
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

export function BountyForm(props: { mode: "create" | "edit" }) {
  const navigate = useNavigate();
  const { id = "" } = useParams();
  const [state, setState] = useState<FormState>(emptyForm);
  const [gzipSize, setGzipSize] = useState<number | null>(null);
  const [fieldError, setFieldError] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(props.mode === "edit");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [canEdit, setCanEdit] = useState(props.mode === "create");
  const [saving, setSaving] = useState(false);
  const [locked, setLocked] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  usePageTitle(props.mode === "create" ? "New bounty · Dito" : "Edit bounty · Dito");

  useEffect(() => {
    if (props.mode !== "edit") return;
    let cancelled = false;
    setLoading(true);
    fetchBounty(id)
      .then(async (bounty) => {
        if (cancelled) return;
        if (bounty.status !== "draft") {
          setLocked(true);
          return;
        }
        setState(bountyToForm(bounty));
        setCanEdit(Boolean(readEditToken(id)));
        // Pull the stored file so the gzip readout works while editing.
        const bytes = bounty.task ? await fetchBountyFile(id).catch(() => null) : null;
        if (!cancelled && bytes) setState((current) => (current.fileBase64 ? current : { ...current, fileBase64: encodeBase64(bytes) }));
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setLoadError(caught instanceof ApiError && caught.status === 404 ? "This bounty doesn't exist." : "Couldn't load this draft.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, props.mode]);

  useEffect(() => {
    const bytes = state.fileBase64 ? decodeBase64(state.fileBase64) : null;
    if (!bytes) {
      setGzipSize(null);
      return;
    }
    let cancelled = false;
    void compressGzip(bytes)
      .then((gzip) => {
        if (cancelled) return;
        setGzipSize(gzip.byteLength);
        // A fresh file starts just under plain gzip.
        setState((current) => (current.targetBytes ? current : { ...current, targetBytes: String(Math.max(1, Math.floor(gzip.byteLength * 0.95))) }));
      })
      .catch(() => {
        if (!cancelled) setGzipSize(null);
      });
    return () => {
      cancelled = true;
    };
  }, [state.fileBase64]);

  function update<Key extends keyof FormState>(key: Key, value: FormState[Key]) {
    setState((current) => ({ ...current, [key]: value }));
    if (fieldError[key]) setFieldError(({ [key]: _gone, ...rest }) => rest);
  }

  function chooseVerifier(kind: BountyVerifier) {
    setState((current) => ({
      ...current,
      verifier: kind,
      rewardNetwork: kind === "swap" ? "hedera-testnet" : kind === "hook" ? "sepolia" : current.rewardNetwork,
      targetBytes: kind === "hook" && !current.targetBytes ? "1" : current.targetBytes,
    }));
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    if (file.size === 0) {
      setFieldError((current) => ({ ...current, fileBase64: "That file is empty" }));
      return;
    }
    if (file.size > maxFileBytes) {
      setFieldError((current) => ({ ...current, fileBase64: `Max ${formatBytes(maxFileBytes / 1024)} KB. This one is ${formatBytes(Math.ceil(file.size / 1024))} KB.` }));
      return;
    }
    const name = fileNameOf(file.name);
    const bytes = new Uint8Array(await file.arrayBuffer());
    setFieldError(({ fileBase64: _a, fileName: _b, ...rest }) => rest);
    setState((current) => ({
      ...current,
      fileName: name,
      fileBase64: encodeBase64(bytes),
      byteLength: bytes.byteLength,
      targetBytes: current.byteLength === bytes.byteLength ? current.targetBytes : "",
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

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = toInput(state);
    const parsed = (props.mode === "create" ? createBountySchema : updateBountySchema).safeParse(input);
    if (!parsed.success) {
      setFieldError(fieldErrors(parsed.error));
      setFormError(null);
      focusFirstInvalid();
      return;
    }

    setFieldError({});
    setFormError(null);
    setSaving(true);
    const save =
      props.mode === "create"
        ? createBounty(parsed.data as BountyDraftInput).then((result) => {
            saveEditToken(result.bounty.id, result.editToken);
            navigate(`/bounties/${result.bounty.id}`);
          })
        : updateBounty(id, parsed.data as BountyUpdateInput, readEditToken(id) ?? "").then(() => {
            navigate(`/bounties/${id}`);
          });

    save
      .catch((caught: unknown) => {
        if (caught instanceof ApiError) {
          setFormError(Object.keys(caught.fields).length > 0 ? null : caught.message);
          setFieldError(caught.fields);
          focusFirstInvalid();
          return;
        }
        setFormError("Couldn't save. Try again.");
      })
      .finally(() => {
        setSaving(false);
      });
  }

  if (loading) {
    return (
      <p className="loading" role="status">
        Loading
      </p>
    );
  }

  if (locked) {
    return (
      <section className="empty-panel">
        <Icon name="lock" className="icon-lg" />
        <h1>Already published</h1>
        <Link className="button" to={`/bounties/${id}`}>
          View bounty
        </Link>
      </section>
    );
  }

  if (loadError) {
    return (
      <section className="error-state" role="alert">
        <h1>Couldn't open this draft</h1>
        <p>{loadError}</p>
        <Link className="button secondary" to="/">
          Back to bounties
        </Link>
      </section>
    );
  }

  if (!canEdit) {
    return (
      <section className="empty-panel">
        <Icon name="lock" className="icon-lg" />
        <h1>Only the browser that made this draft can edit it</h1>
        <Link className="button secondary" to={`/bounties/${id}`}>
          View draft
        </Link>
      </section>
    );
  }

  const target = Number(state.targetBytes);
  const targetBytes = Number.isInteger(target) && target > 0 ? target : null;
  const hasFile = state.byteLength > 0;
  const unit = rewardNetworkInfo[state.rewardNetwork].unit;
  const presets = hasFile ? targetPresets(state.byteLength, gzipSize) : [];
  const difficulty = targetBytes != null && gzipSize != null ? (gzipSize <= targetBytes ? "easy" : "hard") : null;

  return (
    <form className="composer" onSubmit={handleSubmit} noValidate>
      <div className="composer-main">
        <div className="composer-head">
          <p className="crumb">
            <Link to={props.mode === "create" ? "/" : `/bounties/${id}`}>{props.mode === "create" ? "Bounties" : "Back"}</Link>
          </p>
          <h1>{props.mode === "create" ? "New bounty" : "Edit draft"}</h1>
        </div>

        {formError ? (
          <p className="form-error" role="alert">
            {formError}
          </p>
        ) : null}

        <fieldset className="step">
          <legend>
            <span className="step-num">1</span>Verifier
          </legend>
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
                </span>
                <Icon name="paid" className="tile-check" />
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="step">
          <legend>
            <span className="step-num">2</span>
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
              ref={fileInput}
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
                  placeholder={gzipSize ? String(Math.max(1, Math.floor(gzipSize * 0.9))) : "bytes"}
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
                <p id="target-readout" className={`readout-line${difficulty ? ` is-${difficulty}` : ""}`} aria-live="polite">
                  <GzipNote byteLength={state.byteLength} gzipSize={gzipSize} targetBytes={targetBytes} />
                </p>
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

        <fieldset className="step">
          <legend>
            <span className="step-num">3</span>Reward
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
            <div className="field">
              <span className="label" id="network-label">
                Network
              </span>
              <div className="segmented" role="radiogroup" aria-labelledby="network-label">
                {rewardNetworks.map((network) => {
                  const locked = state.verifier === "swap" ? "hedera-testnet" : state.verifier === "hook" ? "sepolia" : null;
                  return (
                  <label key={network} className={state.rewardNetwork === network ? "is-on" : undefined}>
                    <input
                      type="radio"
                      name="rewardNetwork"
                      value={network}
                      checked={state.rewardNetwork === network}
                      disabled={locked != null && locked !== network}
                      onChange={() => update("rewardNetwork", network)}
                    />
                    {rewardNetworkInfo[network].name.replace(/ testnet$/i, "").replace("Ethereum ", "")}
                  </label>
                  );
                })}
              </div>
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
            {fieldError.deadline ? <p className="field-error">{fieldError.deadline}</p> : null}
          </div>
        </fieldset>
      </div>

      <aside className="composer-side" aria-label="Preview">
        <div className="preview-card">
          <StatusMark status="draft" />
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
        <button className="button is-block" type="submit" disabled={saving}>
          {saving ? "Saving…" : props.mode === "create" ? "Save draft" : "Save changes"}
        </button>
        <p className="side-note">
          <Icon name="lock" />
          Nothing is public or paid until you publish.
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
      {fits ? <span className="gzip-note">Already fits. Plain gzip wins.</span> : null}
      {under != null ? <span className="gzip-note">{formatBytes(under)} B under gzip.</span> : null}
    </>
  );
}

function targetPresets(byteLength: number, gzipSize: number | null): Array<{ label: string; bytes: number }> {
  if (gzipSize == null) return [];
  const list = [
    { label: "Beat gzip 5%", bytes: Math.floor(gzipSize * 0.95) },
    { label: "Beat gzip 15%", bytes: Math.floor(gzipSize * 0.85) },
    { label: "Match gzip", bytes: gzipSize },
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

function bountyToForm(bounty: Bounty): FormState {
  return {
    title: bounty.title,
    titleTouched: true,
    rewardAmount: bounty.rewardAmount,
    rewardNetwork: bounty.rewardNetwork,
    verifier: bounty.verifier,
    fileName: bounty.task?.fileName ?? "",
    fileBase64: "",
    byteLength: bounty.task?.byteLength ?? 0,
    targetBytes: bounty.task ? String(bounty.task.targetBytes) : "",
    deadline: toDateTimeLocalValue(bounty.deadline),
  };
}

function toInput(state: FormState): BountyUpdateInput {
  const target = state.targetBytes.trim();
  const input: BountyUpdateInput = {
    title: state.title,
    rewardAmount: state.rewardAmount,
    rewardNetwork: state.rewardNetwork,
    verifier: state.verifier,
    fileName: state.verifier === "compression" ? state.fileName : "",
    targetBytes: state.verifier === "swap" ? 1 : target ? Number(target) : Number.NaN,
    deadline: deadlineToIso(state.deadline),
  };
  if (state.verifier === "compression" && state.fileBase64) input.fileBase64 = state.fileBase64;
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
