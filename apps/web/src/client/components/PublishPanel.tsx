import { compressionPublishSchema, fieldErrors, type BountyDetail } from "@dito/model";
import { useEffect, useState } from "react";
import { ApiError, confirmFunding, fundLocally, publishBounty, type ChainConfig } from "../api";
import { Field } from "./Field";
import { readEditToken } from "../edit-token";
import { fundWithWallet, walletError } from "../wallet";

export function PublishPanel(props: { bounty: BountyDetail; config: ChainConfig | null; onChange: (bounty: BountyDetail) => void }) {
  const token = readEditToken(props.bounty.id);
  const [text, setText] = useState("");
  const [target, setTarget] = useState("");
  const [byteLength, setByteLength] = useState(0);
  const [gzipSize, setGzipSize] = useState<number | null>(null);
  const [fieldError, setFieldError] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const bytes = new TextEncoder().encode(text);
    setByteLength(bytes.byteLength);
    if (!text.trim()) {
      setGzipSize(null);
      return;
    }
    void import("@dito/verifier")
      .then(({ compressGzip }) => compressGzip(bytes))
      .then((gzip) => {
        if (!cancelled) setGzipSize(gzip.byteLength);
      })
      .catch(() => {
        if (!cancelled) setGzipSize(null);
      });
    return () => {
      cancelled = true;
    };
  }, [text]);

  if (props.bounty.status === "draft") {
    if (!token) return null;
    const blocked = props.bounty.rewardNetwork !== "sepolia" || props.bounty.verifier.kind !== "deterministic";
    return (
      <section className="journey" aria-labelledby="publish-title">
        <h2 id="publish-title">Publish a compression bounty</h2>
        {blocked ? (
          <p className="muted">This phase funds a Sepolia bounty whose verifier is deterministic code. Edit the draft to use that, or leave it unfunded.</p>
        ) : (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void handlePublish();
            }}
            noValidate
          >
            <p className="muted">
              Publishing freezes this text and the target size. Escrow will pay the first gzip file that decompresses to these exact bytes and fits the target.
            </p>
            {!props.config?.ready ? <p className="callout">Escrow is not configured on this deployment yet, so this draft cannot be published.</p> : null}
            <Field
              label="Text to compress"
              name="text"
              error={fieldError.text}
              hint={sizeHint(byteLength, gzipSize)}
            >
              <textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="Repeat a sentence so it can be compressed." />
            </Field>
            <Field label="Target size" name="targetBytes" error={fieldError.targetBytes} hint="The gzip file must be this many bytes or smaller.">
              <input inputMode="numeric" value={target} onChange={(event) => setTarget(event.target.value)} placeholder="80" />
            </Field>
            {formError ? (
              <p className="form-error" role="alert">
                {formError}
              </p>
            ) : null}
            <div>
              <button className="button" type="submit" disabled={pending || !props.config?.ready}>
                {pending ? "Publishing…" : "Publish bounty"}
              </button>
            </div>
          </form>
        )}
      </section>
    );
  }

  if (props.bounty.status !== "published") return null;

  return (
    <section className="journey" aria-labelledby="fund-title">
      <h2 id="fund-title">Fund the reward</h2>
      <p className="muted">
        {props.config?.mode === "memory"
          ? "This local chain records the reward without Sepolia. The creating browser can fund it."
          : "Send the reward to escrow from a Sepolia wallet. The contract keeps it until a solution is approved or the deadline passes."}
      </p>
      {formError ? (
        <p className="form-error" role="alert">
          {formError}
        </p>
      ) : null}
      <div>
        <button className="button" type="button" disabled={pending || !props.config?.ready} onClick={() => void handleFund()}>
          {pending ? "Funding…" : props.config?.mode === "memory" ? "Fund on the local chain" : "Fund with wallet"}
        </button>
      </div>
    </section>
  );

  async function handlePublish() {
    if (!token) return;
    const parsed = compressionPublishSchema.safeParse({ text, targetBytes: Number(target) });
    if (!parsed.success) {
      setFieldError(fieldErrors(parsed.error));
      setFormError("Check the highlighted fields");
      return;
    }
    setFieldError({});
    setFormError(null);
    setPending(true);
    try {
      props.onChange(await publishBounty(props.bounty.id, parsed.data, token));
    } catch (error) {
      applyError(error, setFormError, setFieldError);
    } finally {
      setPending(false);
    }
  }

  async function handleFund() {
    if (!props.config?.ready || !props.config.escrowAddress || !props.bounty.verifierAddress) {
      setFormError("Escrow is not configured on this deployment yet.");
      return;
    }
    setFormError(null);
    setPending(true);
    try {
      if (props.config.mode === "memory") {
        if (!token) {
          setFormError("This local bounty can be funded from the browser that created it.");
          return;
        }
        props.onChange(await fundLocally(props.bounty.id, token));
        return;
      }
      const txHash = await fundWithWallet({
        escrow: props.config.escrowAddress,
        bountyId: props.bounty.id,
        verifier: props.bounty.verifierAddress as `0x${string}`,
        rewardAmount: props.bounty.rewardAmount,
        deadline: props.bounty.deadline,
      });
      props.onChange(await confirmFunding(props.bounty.id, txHash));
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : walletError(error));
    } finally {
      setPending(false);
    }
  }
}

function sizeHint(byteLength: number, gzipSize: number | null): string {
  if (!byteLength) return "Dito stores these exact bytes.";
  if (gzipSize == null) return `This text is ${byteLength} bytes.`;
  return `This text is ${byteLength} bytes. A gzip copy is about ${gzipSize} bytes.`;
}

function applyError(error: unknown, setFormError: (value: string) => void, setFieldError: (value: Record<string, string>) => void) {
  if (error instanceof ApiError) {
    setFormError(error.message);
    setFieldError(error.fields);
    return;
  }
  setFormError("Couldn't publish this bounty.");
}
