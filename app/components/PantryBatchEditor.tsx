"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { dateLabel } from "../lib/date-label";
import type { KitchenCommandSender } from "../lib/kitchen-commands";
import type { PantryLocation, PantryStock } from "../lib/kitchen-types";
import { measureInputProblem } from "../lib/kitchen-validation";
import {
  pantryBatchProblem, pantryDateInputProblem, pantryUsagePreview, reconcilePantryPreparation,
  samePantryBatch, type PantryBatchChange,
} from "../lib/pantry-browser";
import { pantryLocationLabel, withPantryLocation } from "../lib/pantry-location";
import { CHICKPEA_CAN_NAME, chickpeaBatchForm, chickpeaCanSize, formatMeasure, pantryAmountDetails } from "../lib/quantities";
import { previewChanged, usePantryPreview, type PreviewKitchen } from "../lib/use-pantry-preview";
import { PantryBatchImpact, type BatchPreview } from "./PantryBatchImpact";
import { Modal } from "./Modal";
import { PantryLocationSelect } from "./PantryLocationSelect";

function withDate(stock: PantryStock, useBy: string): PantryStock {
  const next = { ...stock };
  if (useBy) next.useBy = useBy; else delete next.useBy;
  return next;
}

function fieldValue(stock: PantryStock, field: "measure" | "useBy") {
  return stock[field] ?? "";
}

const INCOMPLETE_DATE = "Complete the calendar date, or clear it if it is unknown.";
const CHANGE_NOT_APPLIED = "This change was not applied. Your draft is kept. Resolve pending kitchen changes and try again.";

type FieldDraft = { snapshot: PantryStock; draft: string; problem: string; badDate: boolean; submitted?: PantryStock; reviewed?: PreviewKitchen["state"] };

/** A valid intermediate keystroke is still a draft, not an inventory change. */
export function PantryBatchField({ stock, field, descriptionId, command, preview }: {
  preview?: BatchPreview;
  stock: PantryStock; field: "measure" | "useBy"; descriptionId: string; command: KitchenCommandSender;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const fresh = (): FieldDraft => ({ snapshot: { ...stock }, draft: fieldValue(stock, field), problem: "", badDate: false });
  const [edit, setEdit] = useState<FieldDraft>(fresh);
  const dirty = edit.draft !== fieldValue(edit.snapshot, field) || edit.badDate;
  const changed = !samePantryBatch(stock, edit.snapshot);
  if (changed && ((edit.submitted && samePantryBatch(stock, edit.submitted)) || (!dirty && !edit.problem))) setEdit(fresh());
  const problem = changed && dirty ? "This batch changed while you were editing. Restore the current value before trying again." : edit.problem;

  function draftStock(value: string) {
    return field === "measure" ? reconcilePantryPreparation(edit.snapshot, { ...edit.snapshot, measure: value }) : withDate(edit.snapshot, value);
  }
  const draft = dirty && !problem && !edit.submitted ? draftStock(edit.draft.trim()) : null;

  const stalePreview = draft && previewChanged(edit.reviewed, preview?.kitchen.state);
  function readDraft(input: HTMLInputElement) {
    const value = input.value, badDate = field === "useBy" && !input.validity.valid;
    const problem = field === "measure" ? measureInputProblem(value) : badDate ? INCOMPLETE_DATE : pantryDateInputProblem(value);
    setEdit(current => ({ ...current, draft: value, problem, badDate, submitted: undefined, reviewed: preview?.kitchen.state }));
  }

  function restore() {
    // A partial native date can have value="" already, so a React reset alone may not clear its segments.
    if (field === "useBy" && inputRef.current) inputRef.current.value = fieldValue(stock, field);
    setEdit(fresh());
  }

  function commit(input: HTMLInputElement) {
    const value = input.value.trim(), valid = input.checkValidity();
    const invalid = field === "measure" ? measureInputProblem(value) : !valid ? INCOMPLETE_DATE : pantryDateInputProblem(value);
    if (invalid) { setEdit(current => ({ ...current, draft: value, badDate: field === "useBy" && !valid, problem: invalid })); return; }
    if (value === fieldValue(stock, field)) { setEdit(fresh()); return; }
    if (!samePantryBatch(stock, edit.snapshot)) {
      setEdit(current => ({ ...current, problem: "This batch changed. Restore the current value before trying again." }));
      return;
    }
    const next = draftStock(value);
    const invalidBatch = pantryBatchProblem(next);
    if (invalidBatch) { setEdit(current => ({ ...current, problem: invalidBatch })); return; }
    // Blur can be the navigation click that unmounts this field. Queue the
    // edit synchronously against its snapshot and current kitchen revision.
    if (stalePreview) return;
    if (!command({ type: "ReplacePantryBatch", snapshot: edit.snapshot, replacement: next })) {
      setEdit(current => ({ ...current, draft: value, problem: CHANGE_NOT_APPLIED, submitted: undefined }));
      return;
    }
    setEdit(current => ({ ...current, draft: value, problem: "", submitted: next, reviewed: undefined }));
  }

  return <div className="pantry-batch-field">
    <label htmlFor={id}><span>{field === "measure" ? "Amount on hand" : "Use by · entered date"}</span>
    <input ref={inputRef} id={id} type={field === "useBy" ? "date" : "text"}
      aria-label={`${field === "measure" ? "Available" : "Use by"} ${stock.name}`}
      aria-invalid={Boolean(problem)} aria-describedby={`${descriptionId}${problem ? ` ${id}-error` : ""}`}
      value={edit.draft} placeholder={field === "measure" ? "Amount unknown" : undefined}
      maxLength={field === "measure" ? 160 : undefined}
      min={field === "useBy" ? "0001-01-01" : undefined} max={field === "useBy" ? "9999-12-31" : undefined}
      onChange={event => readDraft(event.currentTarget)}
      onInput={event => readDraft(event.currentTarget)}
      onInvalid={event => readDraft(event.currentTarget)}
      onBlur={event => commit(event.currentTarget)}
      onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); restore(); }
        if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
      }} /></label>
    {draft && preview && !pantryBatchProblem(draft) && <PantryBatchImpact preview={preview} draft={draft} />}
    {stalePreview && <div role="alert">
      <p>The kitchen changed. Check the new preview before saving.</p>
      <button className="text-button" type="button" onClick={() => {
        setEdit(current => ({ ...current, reviewed: preview?.kitchen.state }));
        inputRef.current?.focus();
      }}>Review draft</button>
    </div>}
    {problem && <><small id={`${id}-error`} className="field-error" role="alert">Not saved: {problem}</small>
      <button className="text-button" type="button" onClick={restore}>Restore current value</button></>}
  </div>;
}

export type PantryBatchAction = "correct" | "use" | "finish";

export function PantryBatchEditor({ snapshot: original, preview, current, command, close, reload, done, recordChange, review, initialMode = "correct", onApplied, returnFocus }: {
  preview?: BatchPreview;
  snapshot: PantryStock; current: PantryStock | undefined; command: KitchenCommandSender;
  close: () => void; reload: () => void; done: (message: string) => void;
  recordChange?: (change: PantryBatchChange) => void;
  returnFocus?: RefObject<HTMLElement | null>;
  initialMode?: PantryBatchAction;
  onApplied?: (stock: PantryStock, message: string) => void;
  review?: { position: number; total: number; reasons: string[]; next: () => void; last: boolean };
}) {
  const id = useId();
  const [snapshot, setSnapshot] = useState(original);
  const guard = usePantryPreview(preview?.kitchen);
  const [mode, setMode] = useState<PantryBatchAction>(initialMode);
  const [name, setName] = useState(snapshot.name);
  const [measure, setMeasure] = useState(snapshot.measure);
  const [useBy, setUseBy] = useState(snapshot.useBy ?? "");
  const [location, setLocation] = useState<PantryLocation | undefined>(snapshot.location);
  const dateInput = useRef<HTMLInputElement>(null);
  const [badDate, setBadDate] = useState(false);
  const [usage, setUsage] = useState("");
  const [requested, setRequested] = useState<{ stock: PantryStock; message: string } | null>(null);
  const [submitError, setSubmitError] = useState("");
  const [observedApplied, setObservedApplied] = useState(false);
  const recorded = useRef(false);
  const conflict = useRef<HTMLDivElement>(null);
  const usagePreview = pantryUsagePreview(snapshot, usage);
  const correction = withPantryLocation(withDate(reconcilePantryPreparation(snapshot, { ...snapshot, name: name.trim(), measure: measure.trim() }), useBy), location);
  const snapshotAmount = pantryAmountDetails(snapshot.measure, snapshot.name);
  const next = mode === "correct" ? correction : mode === "use" ? usagePreview.stock
    : snapshotAmount.kind === "empty" ? snapshot : reconcilePantryPreparation(snapshot, { ...snapshot, measure: formatMeasure(0, snapshotAmount.parsed?.unit ?? "count") });
  const dateProblem = badDate ? INCOMPLETE_DATE : pantryDateInputProblem(useBy);
  const problem = mode === "use" ? usagePreview.problem
    : mode === "correct" && dateProblem ? dateProblem : next ? pantryBatchProblem(next) : "Check this batch.";
  const applied = Boolean(requested && samePantryBatch(current, requested.stock));
  // A later external reversal still conflicts, even if it restores the original snapshot.
  if (applied && !observedApplied) setObservedApplied(true);
  const stale = !samePantryBatch(current, snapshot) || (observedApplied && !applied);
  const action = mode === "correct" ? "Save batch correction" : mode === "use" ? "Subtract usage" : "Confirm finished batch";

  useEffect(() => {
    if (!applied && (stale || guard.changed)) conflict.current?.scrollIntoView({ block: "nearest" });
  }, [applied, stale, guard.changed]);

  useEffect(() => {
    if (!applied || !requested || recorded.current) return;
    recorded.current = true;
    if (!samePantryBatch(snapshot, requested.stock)) recordChange?.({ before: { ...snapshot }, after: { ...requested.stock } });
    onApplied?.(requested.stock, requested.message);
  }, [applied, requested, recordChange, snapshot, onApplied]);

  function reviewCorrection(latest: PantryStock) {
    // Rebase only the fields the cook actually edited.
    if (measure === snapshot.measure) setMeasure(latest.measure);
    if (useBy === (snapshot.useBy ?? "")) setUseBy(latest.useBy ?? "");
    if (location === snapshot.location) setLocation(latest.location);
    setSnapshot(latest);
    guard.review();
  }

  function readDateDraft(input: HTMLInputElement) {
    setUseBy(input.value);
    setBadDate(!input.validity.valid);
  }

  return <Modal className="kitchen-modal-backdrop pantry-batch-backdrop" label={`${review ? "Review" : "Edit"} batch ${snapshot.name}`} close={close} returnFocus={returnFocus}>
    <section className="panel kitchen-modal pantry-batch-editor">
      <header><h2>{review ? "Review pantry batch" : "Edit batch"}</h2>
        {review && <div className="pantry-review-context"><p>Batch {review.position} of {review.total} in this review pass</p>
          {review.reasons.length ? <ul aria-label="Reasons to review this batch">{review.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
            : <p>No remaining amount, past-date, or selected-week unit issue for this batch. Nothing else needs changing for this review.</p>}
          <p>Reviewing does not change stock. Confirm one change, or skip this batch without saving.</p></div>}
        <p><strong>{snapshot.name}</strong>, {pantryLocationLabel(snapshot.location)}, {snapshot.measure || "Amount unknown"}. {snapshot.useBy ? `Entered date ${dateLabel(snapshot.useBy)}` : "No date entered"}</p>
        <p className="quantity-note">Changes apply to this batch only.</p></header>
      {applied && requested ? <>
        <p role="status">{requested.message}</p>
        <p>{requested.stock.name}. Amount on hand: {requested.stock.measure || "Unknown"}. {requested.stock.useBy ? `Entered date ${dateLabel(requested.stock.useBy)}` : "No date entered"}</p>
        <div className="modal-actions"><button className={review ? "secondary-button" : "primary-button"} onClick={() => done(requested.message)}>Done</button>
          {review && <button className="primary-button" onClick={review.next}>{review.last ? "Finish review" : "Review next"}</button>}</div>
      </> : <>
        {stale && <div ref={conflict} className="pantry-batch-conflict" role="alert"><p>{current ? "This batch changed after the editor was opened. Nothing from this editor has overwritten it. Check the current batch before continuing." : "This batch was removed. Close the editor; it will not recreate the batch."}</p>
          {current && <p>Current batch · {current.name}, {current.measure || "amount unknown"}, {pantryLocationLabel(current.location)}{current.useBy && `, ${dateLabel(current.useBy)}`}</p>}
          {current && mode === "correct" && !requested && current.name === snapshot.name && <button type="button" className="secondary-button" onClick={() => reviewCorrection(current)}>Review my correction</button>}
          {current && <button className="secondary-button" onClick={reload}>Load current batch</button>}</div>}
        <div className="pantry-batch-modes" role="group" aria-label="Batch action">
          {([["correct", "Correct batch"], ["use", "Record usage"], ["finish", "Mark finished"]] as const).map(([value, label]) =>
            <button key={value} type="button" className="secondary-button" aria-pressed={mode === value} disabled={Boolean(requested) || guard.checking} onClick={() => setMode(value)}>{label}</button>)}
        </div>
        <form onSubmit={event => {
          event.preventDefault();
          if (!event.currentTarget.reportValidity()) return;
          const replacement = mode === "correct" && dateInput.current ? withDate(correction, dateInput.current.value) : next;
          if (!replacement || problem || pantryBatchProblem(replacement) || stale || requested || guard.checking || guard.saving || guard.changed) return;
          const message = mode === "correct" ? `Batch correction applied for ${replacement.name}.` : mode === "use" ? `Usage subtracted from ${replacement.name}.` : `${replacement.name} marked finished; the empty batch is kept.`;
          const apply = () => {
            if (!samePantryBatch(snapshot, replacement) && !command({ type: "ReplacePantryBatch", snapshot, replacement })) {
              setSubmitError(CHANGE_NOT_APPLIED);
              return;
            }
            setSubmitError("");
            setRequested({ stock: replacement, message });
          };
          if (samePantryBatch(snapshot, replacement)) apply();
          else void guard.confirm(apply);
        }}>
          <fieldset disabled={stale || Boolean(requested) || guard.checking} className="pantry-batch-editor-fields">
            <legend className="pantry-batch-legend">{mode === "correct" ? "Correct the recorded stock" : mode === "use" ? "Subtract from physical stock" : "Finish this batch"}</legend>
            {mode === "correct" ? <>
              <label htmlFor={`${id}-name`}>Ingredient name / form</label>
              <input id={`${id}-name`} value={name} maxLength={200} aria-describedby={`${id}-form-help`} onChange={event => setName(event.target.value)} />
              <p id={`${id}-form-help`} className="quantity-note">{chickpeaCanSize(snapshot) !== null
                ? `Check the size printed on the can. For a 15 oz can, enter “${CHICKPEA_CAN_NAME}” and record how many cans you have.`
                : chickpeaBatchForm(snapshot.name) === "unidentified"
                ? "Enter “dry chickpeas” or “cooked chickpeas” to identify this batch. Keep the amount you have on hand."
                : "Write the form explicitly, for example “cooked rice” or “uncooked rice”. Plain rice means uncooked. Correcting the name does not cook food or convert its amount."}</p>
              <label htmlFor={`${id}-amount`}>Amount on hand</label>
              <input id={`${id}-amount`} value={measure} maxLength={160} placeholder="Amount unknown" aria-describedby={`${id}-amount-help`} onChange={event => setMeasure(event.target.value)} />
              <p id={`${id}-amount-help`} className="quantity-note">{pantryAmountDetails(measure, name).explanation} Enter the physical amount, before planned reservations.</p>
              <PantryLocationSelect label="Storage location" value={location} onChange={setLocation} />
              <label htmlFor={`${id}-date`}>Use by · entered planning date</label>
              <input ref={dateInput} id={`${id}-date`} type="date" min="0001-01-01" max="9999-12-31" value={useBy}
                aria-invalid={Boolean(dateProblem)} aria-describedby={`${id}-date-help${dateProblem ? ` ${id}-error` : ""}`}
                onInput={event => readDateDraft(event.currentTarget)} onChange={event => readDateDraft(event.currentTarget)}
                onInvalid={event => readDateDraft(event.currentTarget)} />
              <p id={`${id}-date-help`} className="quantity-note">Optional and inclusive. This is your planning date, not a food-safety assessment. Clear it if unknown; past dates exclude stock from planning, not from physical on-hand totals.</p>
            </> : mode === "use" ? <>
              <label htmlFor={`${id}-used`}>Amount used from this batch</label>
              <input id={`${id}-used`} value={usage} maxLength={160} placeholder="e.g. 100 g" aria-describedby={`${id}-usage-help`} onChange={event => setUsage(event.target.value)} />
              <p id={`${id}-usage-help`} className="quantity-note">Subtract only what you actually used, in compatible units. Planned reservations are recalculated, not subtracted a second time. This does not mark a dinner cooked.</p>
            </> : <p>Set the amount on hand to zero. The batch, its name and entered date stay in All items. Use Remove in the pantry if you want to remove it with Undo instead.</p>}
          </fieldset>
          {next && !problem && !stale && <p className="pantry-batch-preview">After this change: <strong>{next.name}</strong>. Amount on hand: <strong>{next.measure || "Unknown"}</strong>. {next.useBy ? `Entered date ${dateLabel(next.useBy)}` : "No date entered"}</p>}
          {preview && next && !problem && !stale && !samePantryBatch(snapshot, next) && <PantryBatchImpact preview={preview} draft={next} />}
          {!stale && guard.changed && <div ref={conflict} className="pantry-batch-conflict" role="alert">
            <p>The saved kitchen changed. Check the updated amounts before saving.</p>
            <button type="button" className="secondary-button" onClick={guard.review}>Review updated preview</button>
          </div>}
          {!stale && !guard.changed && guard.error && <p role="alert" className="field-error">{guard.error}</p>}
          {(problem || submitError) && <p id={`${id}-error`} className="field-error" role="alert">{problem || submitError}</p>}
          {guard.saving && !requested && <p role="status">Saving the previous change…</p>}
          {requested && !stale && <p role="status">Applying this batch change…</p>}
          <div className="modal-actions"><button className="secondary-button" type="button" onClick={close}>Cancel</button>
            {review && <button className="secondary-button" type="button" onClick={review.next}>Skip batch</button>}
            <button className="primary-button" disabled={Boolean(problem) || stale || Boolean(requested) || guard.changed || guard.checking || guard.saving}>{guard.checking ? "Checking…" : action}</button></div>
        </form>
      </>}
    </section>
  </Modal>;
}
