import type { Field, FileRef } from "@dito/verifiers";
import { useState } from "react";
import { uploadFile } from "../api";
import { formatBytes } from "../format";
import { Icon } from "./Icons";

/** Renders one verifier setting. Every bounty form is built from these, including community verifiers. */
export function FieldInput(props: { field: Field; value: unknown; error?: string; onChange: (value: unknown) => void }) {
  const { field, value, error, onChange } = props;
  const id = `param-${field.key}`;
  const text = value == null ? "" : String(value);
  let control;
  if (field.kind === "textarea" || field.kind === "code") {
    control = <textarea id={id} className={field.kind === "code" ? "mono" : undefined} rows={field.rows ?? 4} value={text} placeholder={field.placeholder} onChange={(event) => onChange(event.target.value)} spellCheck={false} />;
  } else if (field.kind === "select") {
    control = (
      <select id={id} value={text} onChange={(event) => onChange(event.target.value)}>
        {field.options?.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  } else if (field.kind === "multiselect") {
    const selected = Array.isArray(value) ? (value as string[]) : [];
    control = (
      <div className="chips" role="group" aria-labelledby={`${id}-label`}>
        {field.options?.map((option) => {
          const on = selected.includes(option.value);
          return (
            <button key={option.value} type="button" className={`chip${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => onChange(on ? selected.filter((item) => item !== option.value) : [...selected, option.value])}>
              {option.label}
            </button>
          );
        })}
      </div>
    );
  } else if (field.kind === "files" || field.kind === "file") {
    control = <FilesInput id={id} multiple={field.kind === "files"} value={Array.isArray(value) ? (value as FileRef[]) : []} onChange={onChange} />;
  } else {
    const numeric = field.kind === "integer";
    control = (
      <input
        id={id}
        className={field.kind === "address" || field.kind === "hex" || field.kind === "bigint" ? "mono" : undefined}
        inputMode={numeric || field.kind === "bigint" ? "numeric" : undefined}
        value={text}
        placeholder={field.placeholder ?? (field.kind === "address" ? "0x…" : undefined)}
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
      />
    );
  }
  return (
    <div className="field">
      <label id={`${id}-label`} htmlFor={id}>
        {field.label}
        {field.optional ? <span className="muted"> · optional</span> : null}
      </label>
      {control}
      {field.help ? <p className="hint">{field.help}</p> : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </div>
  );
}

function FilesInput(props: { id: string; multiple: boolean; value: FileRef[]; onChange: (value: FileRef[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function add(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    setError(null);
    try {
      const uploaded = await Promise.all([...list].slice(0, 4).map(uploadFile));
      props.onChange(props.multiple ? [...props.value, ...uploaded].slice(0, 4) : uploaded.slice(0, 1));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="files-input">
      <label className="drop-zone" htmlFor={props.id}>
        <Icon name="upload" />
        <span>{busy ? "Uploading…" : props.multiple ? "Choose up to 4 files (256 KB each)" : "Choose a file"}</span>
        <input id={props.id} type="file" multiple={props.multiple} onChange={(event) => void add(event.target.files)} />
      </label>
      {props.value.length ? (
        <ul className="file-list">
          {props.value.map((file) => (
            <li key={file.sha256}>
              <Icon name="file" />
              <span>{file.name}</span>
              <span className="muted">{formatBytes(file.size)} B</span>
              <button type="button" className="link-button" onClick={() => props.onChange(props.value.filter((item) => item.sha256 !== file.sha256))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="field-error">{error}</p> : null}
    </div>
  );
}
