"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from "react";
import type { PantryLocation, PantryStock, PlannedMeal } from "../lib/kitchen-types";
import type { PantryInputRow } from "../lib/pantry-input";
import { PANTRY_LOCATIONS, pantryLocationLabel, withPantryLocation, type PantryLocationFilter } from "../lib/pantry-location";
import type { KitchenCommandSender } from "../lib/kitchen-commands";
import { addDateDays, weekStart } from "../lib/kitchen-state";
import { measureInputProblem } from "../lib/kitchen-validation";
import {
  browsePantry, compatiblePantryTotals, groupPantryBatches, pantryBatchProblem, pantryDateInputProblem,
  pantryUsagePreview, pantryWeekReservations, samePantryBatch, pantryBatchUndoProblem,
  type PantryBatchChange, type PantrySort,
} from "../lib/pantry-browser";
import { canonicalIngredient, formatMeasure, pantryAmountDetails, pantryStockEligibility, type ParsedMeasure } from "../lib/quantities";
import { pantryReviewTasks, type PantryReviewTask } from "../lib/pantry-review";
import { pantryDateGroups, type PantryFilter } from "../lib/use-soon";
import { Modal } from "./Modal";
import { dateLabel } from "./WeeklyKitchenViews";
import { PantryLocationSelect } from "./PantryLocationSelect";
import { PantrySelectionChips } from "./PantrySelectionChips";
import { pantryDinnerPicks } from "../lib/pantry-dinner";
import { isBasicSeasoning } from "../lib/pantry-recipe-fit";
import { PantryAddForm, PantryMoveDialog, SpiceRackChecklist, type PantryDraftLocations } from "./PantryStorageControls";
import { PantryIngredientDetails } from "./PantryIngredientDetails";

export interface PantryViewProps {
  today: string;
  filter: PantryFilter;
  setFilter: (filter: PantryFilter) => void;
  focusId: string | null;
  focusRequest?: number;
  focusPicks?: boolean;
  select: (id: string) => void;
  search: string;
  setSearch: (value: string) => void;
  sort: PantrySort;
  setSort: (value: PantrySort) => void;
  storage: PantryLocationFilter;
  setStorage: (value: PantryLocationFilter) => void;
  pantry: PantryStock[];
  meals: PlannedMeal[];
  week: string;
  setWeek: (week: string) => void;
  reviewMeal: (date: string) => void;
  draft: string;
  setDraft: (value: string) => void;
  draftLocations: PantryDraftLocations;
  setDraftLocation: (key: string, location: PantryLocation | undefined) => void;
  add: (rows: PantryInputRow[], preserveDraft?: boolean) => boolean;
  remove: (id: string) => void;
  command: KitchenCommandSender;
  error?: string;
  notice?: string;
  addedIds?: string[];
  selectedIngredients: string[];
  toggleIngredient: (key: string) => void;
  findDinners: () => void;
  clearSelection: () => void;
  managementOpen: boolean;
  setManagementOpen: (open: boolean) => void;
}

function totalsText(totals: ParsedMeasure[], empty: string) {
  return totals.filter(amount => amount.quantity > 0).map(amount => formatMeasure(amount.quantity, amount.unit)).join(", ") || empty;
}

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

function focusDisclosure(event: MouseEvent<HTMLButtonElement>) {
  if (event.button !== 0) return;
  // Preserve a pinned draft through Safari's mouse focus default, including synthesized touch clicks.
  // Canceling pointerdown instead would suppress WebKit's tap-generated click entirely.
  event.preventDefault();
  event.currentTarget.focus({ preventScroll: true });
}

type FieldDraft = { snapshot: PantryStock; draft: string; problem: string; badDate: boolean; submitted?: PantryStock };

/** A valid intermediate keystroke is still a draft, not an inventory change. */
function PantryBatchField({ stock, field, descriptionId, command }: {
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

  function readDraft(input: HTMLInputElement) {
    const value = input.value, badDate = field === "useBy" && !input.validity.valid;
    const problem = field === "measure" ? measureInputProblem(value) : badDate ? INCOMPLETE_DATE : pantryDateInputProblem(value);
    setEdit(current => ({ ...current, draft: value, problem, badDate, submitted: undefined }));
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
    const next = field === "measure" ? { ...edit.snapshot, measure: value } : withDate(edit.snapshot, value);
    const invalidBatch = pantryBatchProblem(next);
    if (invalidBatch) { setEdit(current => ({ ...current, problem: invalidBatch })); return; }
    if (!command({ type: "ReplacePantryBatch", snapshot: edit.snapshot, replacement: next })) {
      setEdit(current => ({ ...current, draft: value, problem: CHANGE_NOT_APPLIED, submitted: undefined }));
      return;
    }
    setEdit(current => ({ ...current, draft: value, problem: "", submitted: next }));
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
    {problem && <><small id={`${id}-error`} className="field-error" role="alert">Not saved: {problem}</small>
      <button className="text-button" type="button" onClick={restore}>Restore current value</button></>}
  </div>;
}

type PantryBatchAction = "correct" | "use" | "finish";

function PantryBatchEditor({ snapshot, current, command, close, reload, done, recordChange, review, initialMode = "correct", onApplied }: {
  snapshot: PantryStock; current: PantryStock | undefined; command: KitchenCommandSender;
  close: () => void; reload: () => void; done: (message: string) => void;
  recordChange: (change: PantryBatchChange) => void;
  initialMode?: PantryBatchAction;
  onApplied?: (stock: PantryStock, message: string) => void;
  review?: { position: number; total: number; reasons: string[]; next: () => void; last: boolean };
}) {
  const id = useId();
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
  const usagePreview = pantryUsagePreview(snapshot, usage);
  const correction = withPantryLocation(withDate({ ...snapshot, name: name.trim(), measure: measure.trim() }, useBy), location);
  const snapshotAmount = pantryAmountDetails(snapshot.measure);
  const next = mode === "correct" ? correction : mode === "use" ? usagePreview.stock
    : snapshotAmount.kind === "empty" ? snapshot : { ...snapshot, measure: formatMeasure(0, snapshotAmount.parsed?.unit ?? "count") };
  const dateProblem = badDate ? INCOMPLETE_DATE : pantryDateInputProblem(useBy);
  const problem = mode === "use" ? usagePreview.problem
    : mode === "correct" && dateProblem ? dateProblem : next ? pantryBatchProblem(next) : "Check this batch.";
  const applied = Boolean(requested && samePantryBatch(current, requested.stock));
  // A later external reversal still conflicts, even if it restores the original snapshot.
  if (applied && !observedApplied) setObservedApplied(true);
  const stale = !samePantryBatch(current, snapshot) || (observedApplied && !applied);
  const action = mode === "correct" ? "Save batch correction" : mode === "use" ? "Subtract usage" : "Confirm finished batch";

  useEffect(() => {
    if (!applied || !requested || recorded.current) return;
    recorded.current = true;
    if (!samePantryBatch(snapshot, requested.stock)) recordChange({ before: { ...snapshot }, after: { ...requested.stock } });
    onApplied?.(requested.stock, requested.message);
  }, [applied, requested, recordChange, snapshot, onApplied]);

  function readDateDraft(input: HTMLInputElement) {
    setUseBy(input.value);
    setBadDate(!input.validity.valid);
  }

  return <Modal className="kitchen-modal-backdrop pantry-batch-backdrop" label={`${review ? "Review" : "Edit"} batch ${snapshot.name}`} close={close}>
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
        {stale && <div className="pantry-batch-conflict" role="alert"><p>{current ? "This batch changed after the editor was opened. Nothing from this editor has overwritten it. Load the current batch and review your correction again." : "This batch was removed. Close the editor; it will not recreate the batch."}</p>
          {current && <button className="secondary-button" onClick={reload}>Load current batch</button>}</div>}
        <div className="pantry-batch-modes" role="group" aria-label="Batch action">
          {([["correct", "Correct batch"], ["use", "Record usage"], ["finish", "Mark finished"]] as const).map(([value, label]) =>
            <button key={value} type="button" className="secondary-button" aria-pressed={mode === value} disabled={Boolean(requested)} onClick={() => setMode(value)}>{label}</button>)}
        </div>
        <form onSubmit={event => {
          event.preventDefault();
          if (!event.currentTarget.reportValidity()) return;
          const replacement = mode === "correct" && dateInput.current ? withDate(correction, dateInput.current.value) : next;
          if (!replacement || problem || pantryBatchProblem(replacement) || stale || requested) return;
          const message = mode === "correct" ? `Batch correction applied for ${replacement.name}.` : mode === "use" ? `Usage subtracted from ${replacement.name}.` : `${replacement.name} marked finished; the empty batch is kept.`;
          if (!samePantryBatch(snapshot, replacement) && !command({ type: "ReplacePantryBatch", snapshot, replacement })) {
            setSubmitError(CHANGE_NOT_APPLIED);
            return;
          }
          setSubmitError("");
          setRequested({ stock: replacement, message });
        }}>
          <fieldset disabled={stale || Boolean(requested)} className="pantry-batch-editor-fields">
            <legend className="pantry-batch-legend">{mode === "correct" ? "Correct the recorded stock" : mode === "use" ? "Subtract from physical stock" : "Finish this batch"}</legend>
            {mode === "correct" ? <>
              <label htmlFor={`${id}-name`}>Ingredient name / form</label>
              <input id={`${id}-name`} value={name} maxLength={200} aria-describedby={`${id}-form-help`} onChange={event => setName(event.target.value)} />
              <p id={`${id}-form-help`} className="quantity-note">Write the form explicitly, for example “cooked rice” or “uncooked rice”. Plain rice means uncooked. Correcting the name does not cook food or convert its amount.</p>
              <label htmlFor={`${id}-amount`}>Amount on hand</label>
              <input id={`${id}-amount`} value={measure} maxLength={160} placeholder="Amount unknown" aria-describedby={`${id}-amount-help`} onChange={event => setMeasure(event.target.value)} />
              <p id={`${id}-amount-help`} className="quantity-note">{pantryAmountDetails(measure).explanation} Enter the physical amount, before planned reservations.</p>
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
          {next && !problem && <p className="pantry-batch-preview">After this change: <strong>{next.name}</strong>. Amount on hand: <strong>{next.measure || "Unknown"}</strong>. {next.useBy ? `Entered date ${dateLabel(next.useBy)}` : "No date entered"}</p>}
          {(problem || submitError) && <p id={`${id}-error`} className="field-error" role="alert">{problem || submitError}</p>}
          {requested && !stale && <p role="status">Applying this batch change…</p>}
          <div className="modal-actions"><button className="secondary-button" type="button" onClick={close}>Cancel</button>
            {review && <button className="secondary-button" type="button" onClick={review.next}>Skip batch</button>}
            <button className="primary-button" disabled={Boolean(problem) || stale || Boolean(requested)}>{action}</button></div>
        </form>
      </>}
    </section>
  </Modal>;
}

export function PantryView({ today, filter, setFilter, focusId, focusRequest = 0, focusPicks = false, select, search, setSearch, sort, setSort, storage, setStorage,
  pantry, meals, week, setWeek, reviewMeal, draft, setDraft, draftLocations, setDraftLocation, add, remove, command, error, notice, addedIds = [],
  selectedIngredients = [], toggleIngredient, findDinners, clearSelection, managementOpen, setManagementOpen }: PantryViewProps) {
  const id = useId();
  const addInput = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const picksSection = useRef<HTMLDivElement>(null);
  const findActions = useRef<HTMLDivElement>(null);
  const focusedPicks = useRef(false);
  const [showPicks, setShowPicks] = useState(focusPicks || selectedIngredients.length > 0);
  const undoFocus = useRef<{ stockId: string; preventScroll: boolean } | null>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const amountsButton = useRef<HTMLButtonElement>(null);
  const [reviewMode, setReviewMode] = useState<"attention" | "amounts">("attention");
  const management = useRef<HTMLDetailsElement>(null);
  const returnToReview = useRef(false);
  const returnFromMove = useRef(false);
  const detailsTrigger = useRef<HTMLElement | null>(null);
  const [details, setDetails] = useState<{ key: string; name: string; focusStockId?: string } | null>(null);
  const [detailsFocusRequest, setDetailsFocusRequest] = useState(0);
  const [revealingBatch, setRevealingBatch] = useState<{ id: string } | null>(null);
  const [moving, setMoving] = useState<PantryStock[] | null>(null);
  const disclosureContext = JSON.stringify([filter, search, focusId, focusRequest, addedIds, storage]);
  const [allExpanded, setAllExpanded] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<{ context: string; values: Record<string, boolean> }>({ context: disclosureContext, values: {} });
  const [review, setReview] = useState<{ tasks: PantryReviewTask[]; index: number } | null>(null);
  const [editing, setEditing] = useState<{ snapshot: PantryStock; version: number; mode?: PantryBatchAction } | null>(null);
  const [localNotice, setLocalNotice] = useState("");
  const [lastChange, setLastChange] = useState<PantryBatchChange | null>(null);
  const [undoRequested, setUndoRequested] = useState(false);
  const [undoError, setUndoError] = useState("");
  const [undoFromDetails, setUndoFromDetails] = useState(false);
  const rememberChange = useCallback((change: PantryBatchChange) => {
    undoFocus.current = null;
    setLastChange(change); setUndoRequested(false); setUndoError("");
    setExpandedGroups(current => ({ context: disclosureContext,
      values: { ...(current.context === disclosureContext ? current.values : {}), [canonicalIngredient(change.after.name)]: true } }));
  }, [disclosureContext]);
  const undoProblem = lastChange ? pantryBatchUndoProblem(pantry, lastChange) : "";
  // Acknowledge the functional command only after its result is visible in pantry props.
  if (undoRequested && lastChange) {
    const current = pantry.find(stock => stock.id === lastChange.before.id);
    if (samePantryBatch(current, lastChange.before)) {
      setLocalNotice(`Undid the last batch edit for ${lastChange.before.name}.`);
      if (undoFromDetails && details) {
        setDetails({ key: canonicalIngredient(current!.name), name: current!.name, focusStockId: current!.id });
        setDetailsFocusRequest(request => request + 1);
      }
      setLastChange(null); setUndoRequested(false);
      setUndoFromDetails(false);
    } else if (undoProblem) {
      setUndoRequested(false);
    }
  }
  const [pin, setPin] = useState<{ id: string; order: string[]; context: string } | null>(null);
  const context = JSON.stringify([filter, search, sort, storage]);
  const inStorage = (stock: PantryStock) => storage === "all" || (stock.location ?? "unsorted") === storage;
  const dateGroups = useMemo(() => pantryDateGroups(pantry, today), [pantry, today]);
  const fullGroups = useMemo(() => new Map(groupPantryBatches(pantry).map(group => [group.key, group])), [pantry]);
  const detailsGroup = details ? fullGroups.get(details.key) : undefined;
  const activePantry = useMemo(() => pantry.filter(stock => pantryStockEligibility(stock, today).eligible), [pantry, today]);
  const locationPantry = activePantry.filter(inStorage);
  const locationCount = groupPantryBatches(locationPantry).length;
  const tonightGroups = groupPantryBatches(browsePantry(locationPantry, search, "name"));
  const storageOptions = ([{ value: "all", label: "All" }, ...PANTRY_LOCATIONS,
    ...(pantry.some(stock => !stock.location) ? [{ value: "unsorted", label: "Unsorted" }] : [])] as Array<{ value: PantryLocationFilter; label: string }>)
    .map(area => ({ ...area, count: new Set(activePantry.filter(stock => area.value === "all" || (stock.location ?? "unsorted") === area.value).map(stock => canonicalIngredient(stock.name))).size }));
  const locationLabel = storage === "all" ? "your pantry" : storageOptions.find(area => area.value === storage)!.label;
  const picks = pantryDinnerPicks(pantry, today, selectedIngredients);
  if (!showPicks && (picks.length > 0 || focusPicks)) setShowPicks(true);
  const hasFoodPick = picks.some(pick => pick.available && !isBasicSeasoning(pick.name));
  const unavailableSelections = picks.filter(pick => !pick.available);
  const unavailableCount = pantry.filter(stock => inStorage(stock) && !pantryStockEligibility(stock, today).eligible).length;
  const soonCount = dateGroups.soon.filter(inStorage).length;
  const pastCount = dateGroups.past.filter(inStorage).length;
  const reservations = useMemo(() => pantryWeekReservations(pantry, meals, week, today), [pantry, meals, week, today]);
  const reviewTasks = useMemo(() => pantryReviewTasks(pantry, meals, week, today), [pantry, meals, week, today]);
  const attentionTasks = reviewTasks.filter(task => task.reasons.some(reason => reason.kind !== "unknown"));
  const amountTasks = reviewTasks.filter(task => task.reasons.every(reason => reason.kind === "unknown"));
  const attentionIds = new Set(attentionTasks.map(task => task.pantryId));
  const amountIds = new Set(amountTasks.map(task => task.pantryId));
  const currentReviewTasks = reviewMode === "attention" ? attentionTasks : amountTasks;
  const currentReviewIds = new Set(currentReviewTasks.map(task => task.pantryId));
  const reviewById = new Map(reviewTasks.map(task => [task.pantryId, task]));
  const matches = browsePantry(dateGroups[filter].filter(inStorage), search, sort);
  const visible = new Map(matches.map(stock => [stock.id, stock]));
  const pinned = pin?.context === context ? pantry.find(stock => stock.id === pin.id && inStorage(stock)) : undefined;
  if (pinned) visible.set(pinned.id, pinned);
  // Keep DOM order stable through an inline blur, including Tab to the next field.
  const order = pinned ? [...new Set([...pin!.order, ...visible.keys()])] : [...visible.keys()];
  const displayed = order.flatMap(stockId => { const stock = visible.get(stockId); return stock ? [stock] : []; });
  const displayGroups = groupPantryBatches(displayed);
  const soonIds = new Set(dateGroups.soon.map(stock => stock.id));
  const weekLabel = `${dateLabel(weekStart(week))} – ${dateLabel(addDateDays(weekStart(week), 6))}`;

  function setGroupExpanded(key: string, expanded: boolean) {
    setExpandedGroups(current => ({ context: disclosureContext,
      values: { ...(current.context === disclosureContext ? current.values : {}), [key]: expanded } }));
  }

  function focusAddInput() {
    const disclosure = addInput.current?.closest("details");
    if (disclosure) disclosure.open = true;
    addInput.current?.focus();
    addInput.current?.scrollIntoView({ block: "center" });
  }

  function openManagement(nextFilter: PantryFilter = "all") {
    if (!management.current) return;
    setSearch(""); setFilter(nextFilter);
    setManagementOpen(true);
    management.current.open = true;
    management.current.querySelector("summary")?.focus();
    management.current.scrollIntoView({ block: "start", behavior: "instant" });
  }

  function startMove(stocks: PantryStock[]) {
    if (stocks.length) setMoving(stocks.map(stock => ({ ...stock })));
  }

  function showIngredientDetails(key: string, trigger: HTMLElement) {
    const group = fullGroups.get(key);
    if (!group) return;
    detailsTrigger.current = trigger;
    setLocalNotice("");
    setDetails({ key, name: group.name });
  }

  function closeDetails() {
    setDetails(null);
    requestAnimationFrame(() => {
      const trigger = detailsTrigger.current;
      (trigger?.isConnected && trigger.getClientRects().length ? trigger : heading.current)?.focus({ preventScroll: true });
    });
  }

  function showDetailsManagement() {
    const stock = detailsGroup?.batches[0];
    if (!stock) return;
    setDetails(null); setStorage("all"); setSearch(""); setFilter("all"); setManagementOpen(true);
    setExpandedGroups({ context: JSON.stringify(["all", "", focusId, focusRequest, addedIds, "all"]), values: { [canonicalIngredient(stock.name)]: true } });
    setRevealingBatch({ id: stock.id });
  }

  function startDetailsAction(stock: PantryStock, action: PantryBatchAction | "move") {
    const current = pantry.find(item => item.id === stock.id);
    if (!current) return;
    setDetails({ key: canonicalIngredient(current.name), name: current.name, focusStockId: current.id });
    setLocalNotice("");
    if (action === "move") startMove([current]);
    else setEditing({ snapshot: { ...current }, version: 0, mode: action });
  }

  function finishDetailsAction(stock: PantryStock, message: string) {
    setMoving(null); setEditing(null);
    setDetails({ key: canonicalIngredient(stock.name), name: stock.name, focusStockId: stock.id });
    setLocalNotice(message);
  }

  function undoLastChange(fromDetails: boolean, pointer: boolean) {
    if (!lastChange || pantryBatchUndoProblem(pantry, lastChange)) return;
    if (!command({ type: "UndoPantryBatch", change: lastChange })) {
      setUndoError("Undo was not applied. Resolve pending kitchen changes and try again.");
      return;
    }
    setUndoError("");
    setUndoFromDetails(fromDetails);
    if (!fromDetails) {
      undoFocus.current = { stockId: lastChange.before.id, preventScroll: pointer };
      setStorage("all");
      setGroupExpanded(canonicalIngredient(lastChange.before.name), true);
    }
    setUndoRequested(true);
  }

  function dismissEditUndo(fromDetails: boolean, pointer: boolean) {
    if (!lastChange) return;
    if (!fromDetails) {
      undoFocus.current = { stockId: lastChange.after.id, preventScroll: pointer };
      const current = pantry.find(stock => stock.id === lastChange.after.id);
      if (current) setGroupExpanded(canonicalIngredient(current.name), true);
    } else setDetailsFocusRequest(request => request + 1);
    setLastChange(null);
  }

  function editUndo(fromDetails = false) {
    return lastChange && <section className="pantry-edit-undo" aria-label="Last pantry batch edit">
      <div><strong>Last batch edit: {lastChange.after.name}</strong>
        <p><strong>Before</strong> {lastChange.before.name}, {pantryLocationLabel(lastChange.before.location)}, {lastChange.before.measure || "Amount unknown"}. {lastChange.before.useBy ? `Entered date ${dateLabel(lastChange.before.useBy)}` : "No date entered"}</p>
        <p><strong>After</strong> {lastChange.after.name}, {pantryLocationLabel(lastChange.after.location)}, {lastChange.after.measure || "Amount unknown"}. {lastChange.after.useBy ? `Entered date ${dateLabel(lastChange.after.useBy)}` : "No date entered"}</p>
        <small>Undo restores this batch only, if it has not changed again. Available until you leave Pantry, reload, or dismiss it.</small>
        {undoProblem && <p role="status">{undoProblem}</p>}</div>
      {undoError && <p role="alert" className="field-error">{undoError}</p>}
      <div className="modal-actions"><button type="button" className="secondary-button" disabled={Boolean(undoProblem) || undoRequested || Boolean(editing) || Boolean(moving)} onClick={event => undoLastChange(fromDetails, event.detail > 0)}>Undo last batch edit</button>
        <button type="button" className="text-button" disabled={undoRequested} onClick={event => dismissEditUndo(fromDetails, event.detail > 0)}>Dismiss edit undo</button></div>
    </section>;
  }

  function closeEditor() {
    if (review) returnToReview.current = true;
    setReview(null); setEditing(null);
  }

  function startReview(mode: "attention" | "amounts") {
    const tasks = mode === "attention" ? attentionTasks : amountTasks;
    const first = tasks[0], stock = first && pantry.find(item => item.id === first.pantryId);
    if (!stock) return;
    setReviewMode(mode);
    setLocalNotice("");
    setReview({ tasks, index: 0 });
    setGroupExpanded(canonicalIngredient(stock.name), true);
    setEditing({ snapshot: { ...stock }, version: 0 });
  }

  function advanceReview() {
    if (!review) return;
    // Keep a stable pass; do not unexpectedly add new tasks or revisit a skipped batch.
    const nextIndex = review.tasks.findIndex((task, index) => index > review.index && currentReviewIds.has(task.pantryId));
    const nextTask = review.tasks[nextIndex], stock = nextTask && pantry.find(item => item.id === nextTask.pantryId);
    if (!stock) {
      setLocalNotice(reviewMode === "amounts"
        ? `Amount pass finished. ${amountTasks.length ? `${amountTasks.length} ${amountTasks.length === 1 ? "batch still has" : "batches still have"} an optional amount to add.` : "No optional amounts remain to add."}`
        : `Review pass finished. ${attentionTasks.length ? `${attentionTasks.length} ${attentionTasks.length === 1 ? "batch still needs" : "batches still need"} review. Skipped or unresolved batches remain available for another pass.` : "No batches currently need past-date or selected-week unit review."}`);
      closeEditor();
      return;
    }
    setReview({ ...review, index: nextIndex });
    setGroupExpanded(canonicalIngredient(stock.name), true);
    setEditing({ snapshot: { ...stock }, version: 0 });
  }

  useEffect(() => {
    if (!revealingBatch) return;
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById(`pantry-row-${revealingBatch.id}`);
      row?.scrollIntoView({ block: "center", behavior: "instant" });
      row?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [revealingBatch]);

  useEffect(() => {
    if (editing || !returnToReview.current) return;
    returnToReview.current = false;
    const trigger = reviewMode === "amounts" ? amountsButton.current : reviewButton.current;
    (trigger && !trigger.disabled ? trigger : heading.current)?.focus();
  }, [editing, reviewMode]);

  useEffect(() => {
    if (moving || !returnFromMove.current) return;
    returnFromMove.current = false;
    heading.current?.focus();
  }, [moving]);

  useEffect(() => {
    if (!focusPicks || focusedPicks.current) return;
    // Finish the app's view-scroll restoration before placing this one-time focus.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const target = picksSection.current?.querySelector<HTMLHeadingElement>("h3");
        if (!target) return;
        focusedPicks.current = true;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "center" });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusPicks]);

  useEffect(() => {
    let frame = 0;
    function revealFocusedControl() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const actions = findActions.current, target = document.activeElement;
        if (!actions || !picks.length || !window.matchMedia("(max-width: 860px)").matches
          || !(target instanceof HTMLElement) || !target.closest(".pantry-page")
          || target.closest("dialog") || actions.contains(target)) return;
        const bar = actions.getBoundingClientRect(), box = target.getBoundingClientRect();
        const viewport = window.visualViewport;
        const viewportBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
        if (!bar.height || bar.top < 12 || bar.top >= viewportBottom || bar.bottom < 0) return;
        if (box.bottom > bar.top - 12 && box.top < bar.bottom + 12) {
          window.scrollBy({ top: box.bottom - bar.top + 12, behavior: "instant" });
        }
      });
    }
    document.addEventListener("focusin", revealFocusedControl);
    window.addEventListener("resize", revealFocusedControl);
    window.visualViewport?.addEventListener("resize", revealFocusedControl);
    revealFocusedControl();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", revealFocusedControl);
      window.removeEventListener("resize", revealFocusedControl);
      window.visualViewport?.removeEventListener("resize", revealFocusedControl);
    };
  }, [picks.length]);

  useEffect(() => {
    if ((focusId || focusRequest || filter !== "all") && management.current) management.current.open = true;
  }, [focusId, focusRequest, filter]);

  useEffect(() => {
    if (!focusId) return;
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById(`pantry-row-${focusId}`);
      row?.scrollIntoView({ block: "center" });
      row?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusId, focusRequest, filter]);

  useEffect(() => {
    if (lastChange || !undoFocus.current) return;
    // Returning keyboard focus should reveal the batch. A pointer stays where it acted.
    const { stockId, preventScroll } = undoFocus.current;
    const target = document.getElementById(`pantry-edit-${stockId}`);
    undoFocus.current = null;
    (target?.getClientRects().length ? target : heading.current)?.focus({ preventScroll });
  }, [lastChange]);

  return <div className="pantry-page pantry-batch-browser">
    <section className="panel large-panel">
      <h2 className="pantry-inventory-heading" ref={heading} tabIndex={-1}>Your pantry</h2>
      <div className="pantry-inventory-tools">
        <div className="pantry-storage-tabs" role="group" aria-label="Pantry locations">
          {storageOptions.map(area => <button key={area.value} type="button" className="secondary-button" aria-pressed={storage === area.value}
            onClick={() => { setStorage(area.value); setSearch(""); }}>{area.label} ({area.count})</button>)}
        </div>
        <label className="pantry-storage-mobile">Location<select value={storage} onChange={event => { setStorage(event.target.value as PantryLocationFilter); setSearch(""); }}>
          {storageOptions.map(area => <option key={area.value} value={area.value}>{area.label} ({area.count})</option>)}
        </select></label>
        <PantryAddForm draft={draft} setDraft={setDraft} draftLocations={draftLocations} setDraftLocation={setDraftLocation} inputRef={addInput} location={storage} pantry={pantry} error={error}
          add={rows => {
            setLocalNotice("");
            const accepted = add(rows);
            if (accepted && storage !== "all" && rows.some(row => (row.location ?? "unsorted") !== storage)) setStorage("all");
            return accepted;
          }} />
        <div className="pantry-quick-search">
          <label>Search pantry<input type="search" placeholder="Ingredient name…" value={search} onChange={event => setSearch(event.target.value)} /></label>
          {search && <button className="text-button" type="button" onClick={() => setSearch("")}>Clear pantry search</button>}
        </div>
      </div>
      {storage === "spice-rack" && <SpiceRackChecklist pantry={pantry} today={today} add={add} move={startMove} />}
      {error && <p role="alert" className="field-error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {localNotice && <p role="status">{localNotice}</p>}
      {(soonCount > 0 || pastCount > 0) && <div className="pantry-date-shortcuts" role="group" aria-label="Pantry date reminders">
        <span>Dates in {locationLabel}</span>
        {soonCount > 0 && <button type="button" className="secondary-button" onClick={() => openManagement("soon")}>Use soon ({soonCount} {soonCount === 1 ? "batch" : "batches"})</button>}
        {pastCount > 0 && <button type="button" className="secondary-button" onClick={() => openManagement("past")}>Past entered date ({pastCount} {pastCount === 1 ? "batch" : "batches"})</button>}
      </div>}
      <section className="pantry-tonight" aria-label="Ingredients for tonight">
        <div className="pantry-tonight-heading"><h3>What would you like to use?</h3><span role="status">{search.trim() ? `Showing ${tonightGroups.length} of ${locationCount}` : locationCount} available {locationCount === 1 ? "ingredient" : "ingredients"} in {locationLabel}</span></div>
        {showPicks && <div ref={picksSection} className="pantry-picks-section"><PantrySelectionChips picks={picks} remove={toggleIngredient} clear={() => {
            clearSelection();
            requestAnimationFrame(() => picksSection.current?.querySelector<HTMLHeadingElement>("h3")?.focus());
          }} /></div>}
        {unavailableSelections.length > 0 && <p className="pantry-selection-changed" role="status">Some picks are unavailable. We’ll use your remaining available ingredients.</p>}
        {picks.length > 0 && !hasFoodPick && <p className="quantity-note" role="status">Pick an available food ingredient as well as seasonings to find dinner.</p>}
        <div className="pantry-tonight-list">
          {tonightGroups.map(group => {
            const selected = selectedIngredients.includes(group.key);
            const amount = totalsText(group.onHand, "");
            const date = group.batches.flatMap(stock => stock.useBy ? [stock.useBy] : []).sort()[0];
            return <div className="pantry-tonight-item" key={group.key}>
              <button type="button" className="pantry-tonight-ingredient" aria-pressed={selected}
                aria-label={`Use ${group.name} tonight`} onClick={() => toggleIngredient(group.key)}>
                <span className="pantry-selection-mark" aria-hidden="true">{selected ? "✓" : "+"}</span>
                <span className="stock-identity">
                  <strong>{group.name}</strong>
                  <small className="pantry-location-badges">{[...new Set(group.batches.map(stock => pantryLocationLabel(stock.location)))].join(", ")}</small>
                </span>
                {(amount || date) && <span className="stock-amount">
                  {amount && <span>{group.unknownCount ? "Known amount: " : ""}{amount}</span>}
                  {date && <small>Use by {dateLabel(date)}</small>}
                </span>}
              </button>
              <button type="button" className="text-button pantry-ingredient-details" aria-label={`Details for ${group.name}`}
                onClick={event => showIngredientDetails(group.key, event.currentTarget)}>Details</button>
            </div>;
          })}
        </div>
        {!tonightGroups.length && <p className="pantry-quick-empty">{search ? "No ingredients match your search in this location." : pantry.length ? "No available ingredients in this view. Add food here, choose another location, or review saved amounts and dates below." : "Start with a few ingredients you already have. No measuring needed."}</p>}
        {unavailableCount > 0 && <p className="pantry-managed-note">{unavailableCount} finished or past-date {unavailableCount === 1 ? "batch is" : "batches are"} kept in {locationLabel}. <button type="button" className="text-button" onClick={() => openManagement()}>Review saved batches</button></p>}
      </section>
      <div ref={findActions} className={`pantry-tonight-selection pantry-find-actions${picks.length ? " has-picks" : ""}`}>
        <p role="status">{picks.length ? `${picks.length} picked` : "Pick ingredients for dinner ideas."}</p>
        <div><button className="primary-button" type="button" disabled={!hasFoodPick} onClick={() => { if (hasFoodPick) findDinners(); }}>Find dinners</button></div>
      </div>
      {editUndo()}
      <details ref={management} className="pantry-management" open={managementOpen} onToggle={event => setManagementOpen(event.currentTarget.open)}>
      <summary>Manage amounts, dates and batches</summary>
      <section className="pantry-review-summary" aria-label="Pantry stocktake">
        <div><h3>Keep your pantry accurate</h3>
          <p>{attentionTasks.length ? `${attentionTasks.length} ${attentionTasks.length === 1 ? "batch to review" : "batches to review"}` : "No batches currently need review"} across your full pantry, including batches hidden by search or filters.</p>
          <p className="quantity-note">Past entered dates and unit mismatches affecting saved dinners in {weekLabel}. Dates are planning reminders, not a food-safety assessment.</p>
          {amountTasks.length > 0 && <p className="pantry-optional-amounts">{amountTasks.length} {amountTasks.length === 1 ? "batch has" : "batches have"} an unknown amount. Adding amounts is optional and improves shopping estimates.</p>}</div>
        <div className="pantry-review-actions"><button ref={reviewButton} className="primary-button" type="button" disabled={!attentionTasks.length} onClick={() => startReview("attention")}>Review pantry</button>
          {amountTasks.length > 0 && <button ref={amountsButton} className="text-button" type="button" onClick={() => startReview("amounts")}>Add amounts for better shopping estimates</button>}</div>
      </section>
      <details className="pantry-planning-help"><summary>How amounts and reservations work</summary>
        <p><strong>On hand is not the same as available.</strong> Reservations below are estimates for {reservations.mealCount} saved, uncooked {reservations.mealCount === 1 ? "dinner" : "dinners"} in {weekLabel}. They do not change physical stock.</p>
        <p>Only compatible units are totaled. Available today excludes past entered dates and those reservations; each dinner also checks its own date. Entered dates are optional planning dates, not food-safety advice.</p>
        <p>Inline changes apply when you leave the field, or with Enter where supported by the date control. Escape restores the current value.</p>
      </details>
      <div className="pantry-reservation-week" role="group" aria-label="Pantry reservation week">
        <span><strong>Reservation week</strong> {weekLabel}</span>
        <div><button type="button" className="secondary-button" aria-label="Previous week for pantry reservations" onClick={() => setWeek(addDateDays(weekStart(week), -7))}>Previous week</button>
          <button type="button" className="secondary-button" disabled={weekStart(week) === weekStart(today)} onClick={() => setWeek(weekStart(today))}>Current week</button>
          <button type="button" className="secondary-button" aria-label="Next week for pantry reservations" onClick={() => setWeek(addDateDays(weekStart(week), 7))}>Next week</button></div>
      </div>
      <div className="pantry-inventory-controls">
        <label>Sort pantry<select value={sort} onChange={event => setSort(event.target.value as PantrySort)}><option value="current">Current order</option><option value="name">Name (A–Z)</option><option value="useBy">Earliest use-by date</option></select></label>
      </div>
      <div className="pantry-filters" role="group" aria-label="Pantry review filters">
        {([["all", "All items"], ["soon", "Use soon"], ["past", "Past entered date"], ["undated", "No date entered"], ["unknown", "Unknown amounts"], ["empty", "Finished batches"]] as const).map(([value, label]) =>
          <button key={value} className="secondary-button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label} ({dateGroups[value].length})</button>)}
      </div>
      <div className="pantry-disclosure-actions"><button className="secondary-button" type="button" disabled={!displayGroups.length} onMouseDown={focusDisclosure} onClick={() => {
        setAllExpanded(true); setExpandedGroups({ context: disclosureContext, values: {} });
      }}>Show all batches</button><button className="secondary-button" type="button" disabled={!displayGroups.length} onMouseDown={focusDisclosure} onClick={() => {
        setAllExpanded(false); setExpandedGroups({ context: disclosureContext, values: Object.fromEntries(displayGroups.map(group => [group.key, false])) });
      }}>Hide all batches</button>
        {dateGroups.empty.length > 0 && <button className="text-button" type="button" onClick={() => { setSearch(""); setFilter("empty"); }}>Review finished batches</button>}
      </div>
      <p className="quantity-note" role="status">Showing {matches.length} of {dateGroups[filter].length} batches in this view.{pinned && !matches.some(stock => stock.id === pinned.id) ? " The batch being edited is also kept in view until you leave its group." : ""}</p>
      {/* Removing a large group must not anchor the viewport to the previous batch. */}
      <div className="pantry-ingredient-groups" style={{ overflowAnchor: "none" }}>
        {displayGroups.map(group => {
          const full = fullGroups.get(group.key)!;
          const reserved = compatiblePantryTotals(full.batches.map(stock => reservations.byId.get(stock.id)?.reserved ?? null));
          const available = compatiblePantryTotals(full.batches.map(stock => reservations.byId.get(stock.id)?.available ?? null));
          const groupId = `${id}-group-${encodeURIComponent(group.key)}`;
          const expanded = (expandedGroups.context === disclosureContext ? expandedGroups.values[group.key] : undefined)
            ?? (allExpanded || filter !== "all" || Boolean(search.trim()) || full.batches.some(stock => stock.id === focusId || stock.id === revealingBatch?.id || addedIds.includes(stock.id)));
          const needsReview = full.batches.filter(stock => attentionIds.has(stock.id)).length;
          const optionalAmounts = full.batches.filter(stock => amountIds.has(stock.id)).length;
          const dueSoon = full.batches.filter(stock => soonIds.has(stock.id)).length;
          return <section className="pantry-ingredient-group" aria-labelledby={groupId} key={group.key}
            onBlurCapture={event => {
              // Disclosure changes must hide, not unmount, a filtered-out row with an active draft.
              if (event.relatedTarget instanceof HTMLElement && event.relatedTarget.closest(".pantry-disclosure-actions")) return;
              if (!event.currentTarget.contains(event.relatedTarget)) setPin(current => current && full.batches.some(stock => stock.id === current.id) ? null : current);
            }}>
            <header className="pantry-group-heading"><div><h3 id={groupId}>{full.name}</h3><p>{full.batches.length} {full.batches.length === 1 ? "batch" : "batches"}{full.emptyCount > 0 ? `, ${full.emptyCount} finished` : ""}</p>
                {!expanded && <p className="pantry-on-hand-summary"><strong>On hand: {totalsText(full.onHand, full.unknownCount ? "No known amount" : "0")}</strong>{full.unknownCount > 0 ? ` + ${full.unknownCount} ${full.unknownCount === 1 ? "batch" : "batches"} with unknown amount` : ""}</p>}
                {(needsReview > 0 || optionalAmounts > 0 || dueSoon > 0) && <p className="pantry-attention">{[needsReview ? `${needsReview} to review` : "", dueSoon ? `${dueSoon} use soon` : "", optionalAmounts ? `${optionalAmounts} optional amounts` : ""].filter(Boolean).join(", ")}</p>}</div>
              <div className="pantry-group-actions"><button type="button" className="secondary-button" onMouseDown={focusDisclosure} aria-expanded={expanded} aria-controls={`${groupId}-batches`}
                aria-label={`${expanded ? "Hide" : "Show"} batches for ${full.name}`} onClick={() => setGroupExpanded(group.key, !expanded)}>{expanded ? "Hide batches" : "Show batches"}</button>
              <button className="secondary-button" aria-label={`Add another batch of ${full.name}`} onClick={() => {
                setDraft(draft.trim() ? `${draft}${draft.endsWith("\n") ? "" : "\n"}${full.name}: ` : `${full.name}: `);
                setLocalNotice(`Add an optional amount for ${full.name}, then choose Add to pantry to review the new batch. Existing batches stay separate.`);
                focusAddInput();
              }}>Add another batch</button></div></header>
            {group.batches.length !== full.batches.length && <p className="quantity-note">Totals include all {full.batches.length} batches of this ingredient; {group.batches.length} shown in this view.</p>}
            <div id={`${groupId}-batches`} className="pantry-group-body" hidden={!expanded}>
            <dl className="pantry-group-totals">
              <div><dt>Amount on hand</dt><dd>{totalsText(full.onHand, full.unknownCount ? "No known amount" : "0")}{full.unknownCount > 0 && <small>Plus {full.unknownCount} {full.unknownCount === 1 ? "batch" : "batches"} with an unknown amount</small>}</dd></div>
              <div><dt>Reserved for selected week</dt><dd>{totalsText(reserved, "None confirmed")}</dd></div>
              <div><dt>Available today after reservations</dt><dd>{totalsText(available, "0 confirmed")}</dd></div>
            </dl>
            {group.batches.map(item => {
              const amount = pantryAmountDetails(item.measure);
              const eligibility = pantryStockEligibility(item, today);
              const planning = reservations.byId.get(item.id);
              const rowId = `${id}-batch-${encodeURIComponent(item.id)}`;
              return <div className="unified-pantry-item pantry-batch-row" key={item.id} id={`pantry-row-${item.id}`}
                onFocusCapture={() => setPin(current => current?.id === item.id && current.context === context ? current : { id: item.id, order: displayed.map(stock => stock.id), context })}>
                <div className="pantry-batch-identity"><strong>{item.name}</strong><small>{pantryLocationLabel(item.location)}, batch {full.batches.findIndex(stock => stock.id === item.id) + 1} of {full.batches.length}</small>
                  {addedIds.includes(item.id) && <span className="pantry-new-batch">Just added</span>}</div>
                <PantryBatchField stock={item} field="measure" command={command} descriptionId={`${rowId}-amount`} />
                <PantryBatchField stock={item} field="useBy" command={command} descriptionId={`${rowId}-date`} />
                <div className="pantry-batch-notes">
                  <p id={`${rowId}-amount`}>{amount.explanation}</p>
                  <p id={`${rowId}-date`}>{!item.useBy ? "No date entered; date is unknown." : !eligibility.eligible && amount.kind !== "empty" ? `${eligibility.reason} Still included in physical on-hand totals.` : "Entered planning date, inclusive; not a food-safety assessment."}</p>
                  {planning?.reserved && planning.available ? <p>Reserved for selected week: {formatMeasure(planning.reserved.quantity, planning.reserved.unit)}. Available today after reservations: {formatMeasure(planning.available.quantity, planning.available.unit)}</p>
                    : <p>No confirmed reservation or availability for an unknown amount.</p>}
                  {Boolean(planning?.reservations.length) && <details className="pantry-reservation-details"><summary>Reserved for {planning!.reservations.length} {planning!.reservations.length === 1 ? "dinner" : "dinners"}</summary>
                    <ul>{planning!.reservations.map(reservation => <li key={reservation.mealId}><span>{dateLabel(reservation.date)}, {reservation.title}, <strong>{reservation.measure}</strong></span>
                      <button type="button" className="text-button" aria-label={`Review dinner: ${reservation.title} on ${reservation.date}`} onClick={() => reviewMeal(reservation.date)}>Review dinner</button></li>)}</ul>
                  </details>}
                </div>
                <div className="pantry-row-actions">
                  <button className="text-button" aria-label={`Move batch ${item.name}`} onClick={() => startMove([item])}>Move</button>
                  {soonIds.has(item.id) && <button className="text-button" onClick={() => select(item.id)} aria-label={`Find dinners using ${item.name}`}>Find dinner</button>}
                  <button id={`pantry-edit-${item.id}`} className="text-button" aria-label={`Edit batch ${item.name}`} onClick={() => setEditing({ snapshot: { ...item }, version: 0 })}>Edit batch</button>
                  <button className="text-button" onClick={() => remove(item.id)} aria-label={`Remove ${item.name}`}>Remove</button>
                </div>
              </div>;
            })}
            </div>
          </section>;
        })}
      </div>
      {!pantry.length ? <div className="pantry-empty-state"><h3>Your pantry is empty</h3><p>Add an ingredient above. You can leave the amount and date unknown and fill them in later.</p><button className="secondary-button" onClick={focusAddInput}>Add your first ingredient</button></div>
        : !displayed.length && <div className="pantry-empty-state"><h3>{!dateGroups[filter].length ? "No batches in this view" : "No pantry items match your search in this view."}</h3>
          <p>{!dateGroups[filter].length && filter === "undated" ? "Every nonempty batch has an entered planning date. Empty batches remain in All items."
                      : !dateGroups[filter].length && filter === "unknown" ? "Every batch has a recognized amount. A known amount still needs compatible recipe units."
                      : !dateGroups[filter].length && filter === "empty" ? "No batches have a known zero amount. Unknown amounts are not treated as finished."
                      : "Clear the search or choose All items to review the rest of your pantry."}</p>
          {search && <button className="secondary-button" onClick={() => setSearch("")}>Clear search</button>}
          {filter !== "all" && <button className="secondary-button" onClick={() => setFilter("all")}>Show all items</button>}</div>}
      </details>
    </section>
    {details && !moving && !editing && <PantryIngredientDetails name={detailsGroup?.name ?? details.name} stocks={detailsGroup?.batches ?? []} today={today}
      notice={localNotice} undo={editUndo(true)} focusStockId={details.focusStockId} focusRequest={detailsFocusRequest} close={closeDetails} action={startDetailsAction} manage={showDetailsManagement} />}
    {moving && <PantryMoveDialog snapshots={moving} pantry={pantry} command={command} recordChange={rememberChange}
      onApplied={details ? stock => finishDetailsAction(stock, `Moved ${stock.name} to ${pantryLocationLabel(stock.location)}.`) : undefined}
      close={() => setMoving(null)} done={stock => {
        returnFromMove.current = true;
        setMoving(null); setLocalNotice(`Moved ${stock.name} to ${pantryLocationLabel(stock.location)}.`);
        if (storage !== "all") setStorage(stock.location ?? "unsorted");
        setSearch("");
      }} />}
    {editing && <PantryBatchEditor key={`${editing.snapshot.id}:${editing.version}`} snapshot={editing.snapshot} current={pantry.find(stock => stock.id === editing.snapshot.id)} command={command} recordChange={rememberChange}
      initialMode={editing.mode} onApplied={details ? finishDetailsAction : undefined}
      close={closeEditor} done={message => { setLocalNotice(message); closeEditor(); }}
      review={review ? { position: review.index + 1, total: review.tasks.length,
        reasons: reviewById.get(editing.snapshot.id)?.reasons.map(reason => reason.message) ?? [], next: advanceReview, last: review.index === review.tasks.length - 1 } : undefined}
      reload={() => { const current = pantry.find(stock => stock.id === editing.snapshot.id); if (current) setEditing({ snapshot: { ...current }, version: editing.version + 1, mode: editing.mode }); }} />}
  </div>;
}
