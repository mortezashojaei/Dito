import {
  bountyDraftInputSchema,
  fieldErrors,
  rewardNetworkInfo,
  rewardNetworks,
  verifierKindInfo,
  verifierKinds,
  type BountyDraftInput,
  type RewardNetwork,
  type VerifierKind,
} from "@dito/model";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, createBounty, fetchBounty, updateBounty } from "../api";
import { Field } from "../components/Field";
import { readEditToken, saveEditToken } from "../edit-token";
import { deadlineToIso, toDateTimeLocalValue } from "../format";
import { usePageTitle } from "../use-page-title";

type FormState = {
  title: string;
  requirements: string;
  inputs: string;
  acceptanceCriteria: string;
  rewardAmount: string;
  rewardNetwork: RewardNetwork;
  verifierKind: VerifierKind;
  verifierName: string;
  verifierDetails: string;
  deadline: string;
};

export function BountyForm(props: { mode: "create" | "edit" }) {
  const navigate = useNavigate();
  const { id = "" } = useParams();
  const [state, setState] = useState<FormState>(() => (props.mode === "create" ? emptyForm() : emptyForm()));
  const [fieldError, setFieldError] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(props.mode === "edit");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [canEdit, setCanEdit] = useState(props.mode === "create");
  const [saving, setSaving] = useState(false);
  const [locked, setLocked] = useState(false);
  usePageTitle(props.mode === "create" ? "New bounty · Dito" : "Edit bounty · Dito");

  useEffect(() => {
    if (props.mode !== "edit") return;
    let cancelled = false;
    setLoading(true);
    fetchBounty(id)
      .then((bounty) => {
        if (cancelled) return;
        if (bounty.status !== "draft") {
          setLocked(true);
          return;
        }
        setState(bountyToForm(bounty));
        setCanEdit(Boolean(readEditToken(id)));
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setLoadError(
          caught instanceof ApiError && caught.status === 404
            ? "This bounty doesn't exist."
            : "Couldn't load this draft.",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, props.mode]);

  function update<Key extends keyof FormState>(key: Key, value: FormState[Key]) {
    setState((current) => ({ ...current, [key]: value }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = bountyDraftInputSchema.safeParse(toInput(state));
    if (!parsed.success) {
      setFieldError(fieldErrors(parsed.error));
      setFormError("Check the highlighted fields.");
      focusFirstInvalid();
      return;
    }

    setFieldError({});
    setFormError(null);
    setSaving(true);
    const save =
      props.mode === "create"
        ? createBounty(parsed.data).then((result) => {
            saveEditToken(result.bounty.id, result.editToken);
            navigate(`/bounties/${result.bounty.id}`);
          })
        : updateBounty(id, parsed.data, readEditToken(id) ?? "").then(() => {
            navigate(`/bounties/${id}`);
          });

    save.catch((caught: unknown) => {
      if (caught instanceof ApiError) {
        setFormError(caught.message);
        setFieldError(caught.fields);
        focusFirstInvalid();
        return;
      }
      setFormError("Dito couldn't save this draft. Try again.");
    }).finally(() => {
      setSaving(false);
    });
  }

  if (loading) return <p className="muted">Loading draft…</p>;

  if (locked) {
    return (
      <section className="empty-panel">
        <h1>This bounty is fixed</h1>
        <p className="muted">Published bounties stay as they were funded.</p>
        <Link className="button" to={`/bounties/${id}`}>
          View bounty
        </Link>
      </section>
    );
  }

  if (loadError) {
    return (
      <section className="error-state" role="alert">
        <h1>Edit bounty</h1>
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
        <h1>Edit bounty</h1>
        <p>This draft can be edited in the browser that created it.</p>
        <Link className="button secondary" to={`/bounties/${id}`}>
          View draft
        </Link>
      </section>
    );
  }

  const trust = verifierKindInfo[state.verifierKind].trust;

  return (
    <form className="sheet" onSubmit={handleSubmit} noValidate>
      <div className="sheet-head">
        <p className="eyebrow">Unfunded draft</p>
        <h1>{props.mode === "create" ? "New bounty" : "Edit bounty"}</h1>
        <p className="lede">Describe the problem, the reward, and who checks the solution. Saving does not collect the reward. A Sepolia draft with a deterministic verifier can be published and funded from its page.</p>
      </div>
      {formError ? (
        <p className="form-error" role="alert">
          {formError}
        </p>
      ) : null}

      <div className="sheet-body">
        <fieldset className="sheet-section problem">
          <legend>The problem</legend>
          <Field label="Title" name="title" error={fieldError.title}>
            <input value={state.title} maxLength={120} onChange={(event) => update("title", event.target.value)} />
          </Field>
          <Field label="Requirements" name="requirements" error={fieldError.requirements}>
            <textarea
              value={state.requirements}
              maxLength={8000}
              onChange={(event) => update("requirements", event.target.value)}
            />
          </Field>
          <Field label="Inputs" name="inputs" hint="What the solver receives." error={fieldError.inputs}>
            <textarea value={state.inputs} maxLength={8000} onChange={(event) => update("inputs", event.target.value)} />
          </Field>
          <Field label="Acceptance criteria" name="acceptanceCriteria" error={fieldError.acceptanceCriteria}>
            <textarea
              value={state.acceptanceCriteria}
              maxLength={8000}
              onChange={(event) => update("acceptanceCriteria", event.target.value)}
            />
          </Field>
        </fieldset>

        <div>
          <fieldset className="sheet-section">
            <legend>Reward and deadline</legend>
            <Field
              label="Reward"
              name="rewardAmount"
              hint="Native testnet currency. Not collected yet."
              error={fieldError.rewardAmount}
            >
              <input
                value={state.rewardAmount}
                inputMode="decimal"
                placeholder="0.05"
                onChange={(event) => update("rewardAmount", event.target.value)}
              />
            </Field>
            <Field label="Network" name="rewardNetwork" error={fieldError.rewardNetwork}>
              <select
                value={state.rewardNetwork}
                onChange={(event) => update("rewardNetwork", event.target.value as RewardNetwork)}
              >
                {rewardNetworks.map((network) => (
                  <option key={network} value={network}>
                    {rewardNetworkInfo[network].name} — {rewardNetworkInfo[network].unit}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Deadline" name="deadline" error={fieldError.deadline}>
              <input
                type="datetime-local"
                value={state.deadline}
                onChange={(event) => update("deadline", event.target.value)}
              />
            </Field>
          </fieldset>

          <fieldset className="sheet-section verifier">
            <legend>Verifier</legend>
            <Field label="Type" name="verifierKind" error={fieldError["verifier.kind"]}>
              <select
                value={state.verifierKind}
                onChange={(event) => update("verifierKind", event.target.value as VerifierKind)}
              >
                {verifierKinds.map((kind) => (
                  <option key={kind} value={kind}>
                    {verifierKindInfo[kind].label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Verifier name" name="verifierName" error={fieldError["verifier.name"]}>
              <input
                value={state.verifierName}
                maxLength={120}
                onChange={(event) => update("verifierName", event.target.value)}
              />
            </Field>
            <Field label="Verifier details" name="verifierDetails" error={fieldError["verifier.details"]}>
              <textarea
                value={state.verifierDetails}
                maxLength={4000}
                onChange={(event) => update("verifierDetails", event.target.value)}
              />
            </Field>
            <p className="callout">{trust}</p>
          </fieldset>
        </div>
      </div>

      <div className="sheet-actions">
        <button className="button" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save draft"}
        </button>
        <Link className="button secondary" to={props.mode === "create" ? "/" : `/bounties/${id}`}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

function emptyForm(): FormState {
  const deadline = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  deadline.setMinutes(0, 0, 0);
  return {
    title: "",
    requirements: "",
    inputs: "",
    acceptanceCriteria: "",
    rewardAmount: "",
    rewardNetwork: "sepolia",
    verifierKind: "deterministic",
    verifierName: "",
    verifierDetails: "",
    deadline: toDateTimeLocalValue(deadline.toISOString()),
  };
}

function bountyToForm(bounty: BountyDraftInput & { deadline: string }): FormState {
  return {
    title: bounty.title,
    requirements: bounty.requirements,
    inputs: bounty.inputs,
    acceptanceCriteria: bounty.acceptanceCriteria,
    rewardAmount: bounty.rewardAmount,
    rewardNetwork: bounty.rewardNetwork,
    verifierKind: bounty.verifier.kind,
    verifierName: bounty.verifier.name,
    verifierDetails: bounty.verifier.details,
    deadline: toDateTimeLocalValue(bounty.deadline),
  };
}

function toInput(state: FormState): BountyDraftInput {
  return {
    title: state.title,
    requirements: state.requirements,
    inputs: state.inputs,
    acceptanceCriteria: state.acceptanceCriteria,
    rewardAmount: state.rewardAmount,
    rewardNetwork: state.rewardNetwork,
    verifier: {
      kind: state.verifierKind,
      name: state.verifierName,
      details: state.verifierDetails,
    },
    deadline: deadlineToIso(state.deadline),
  };
}

function focusFirstInvalid() {
  window.setTimeout(() => {
    document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  }, 0);
}
