"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from "react";
import type { PantryLocation, PantryStock, PlannedMeal } from "../lib/kitchen-types";
import type { PantryInputRow } from "../lib/pantry-input";
import { PANTRY_LOCATIONS, pantryLocationLabel, type PantryLocationFilter } from "../lib/pantry-location";
import type { KitchenCommandSender } from "../lib/kitchen-commands";
import { addDateDays, weekStart } from "../lib/kitchen-state";
import {
  browsePantry, compatiblePantryTotals, groupPantryBatches, pantryWeekReservations, samePantryBatch, pantryBatchUndoProblem,
  type PantryBatchChange, type PantrySort,
} from "../lib/pantry-browser";
import { canonicalIngredient, formatMeasure, pantryAmountDetails, pantryStockEligibility, type ParsedMeasure } from "../lib/quantities";
import { usePantryReview } from "../lib/use-pantry-review";
import { pantryDateGroups, type PantryFilter } from "../lib/use-soon";
import { dateLabel } from "../lib/date-label";
import type { PreviewKitchen } from "../lib/use-pantry-preview";
import { PantryBatchEditor, PantryBatchField, type PantryBatchAction } from "./PantryBatchEditor";
import { PantrySelectionChips } from "./PantrySelectionChips";
import { pantryDinnerPicks } from "../lib/pantry-dinner";
import { isBasicSeasoning } from "../lib/pantry-recipe-fit";
import { PantryAddForm, PantryMoveDialog, SpiceRackChecklist, type PantryDraftLocations } from "./PantryStorageControls";
import { PantryIngredientDetails } from "./PantryIngredientDetails";

export interface PantryViewProps {
  kitchen?: PreviewKitchen;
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

function focusDisclosure(event: MouseEvent<HTMLButtonElement>) {
  if (event.button !== 0) return;
  // Preserve a pinned draft through Safari's mouse focus default, including synthesized touch clicks.
  // Canceling pointerdown instead would suppress WebKit's tap-generated click entirely.
  event.preventDefault();
  event.currentTarget.focus({ preventScroll: true });
}

export function PantryView({ kitchen, today, filter, setFilter, focusId, focusRequest = 0, focusPicks = false, select, search, setSearch, sort, setSort, storage, setStorage,
  pantry, meals, week, setWeek, reviewMeal, draft, setDraft, draftLocations, setDraftLocation, add, remove, command, error, notice, addedIds = [],
  selectedIngredients = [], toggleIngredient, findDinners, clearSelection, managementOpen, setManagementOpen }: PantryViewProps) {
  const id = useId();
  // With no reservations, ordinary batch edits can still go through the offline queue.
  const preview = kitchen && meals.some(meal => meal.status !== "cooked" && weekStart(meal.date) === weekStart(week))
    ? { kitchen, week, today } : undefined;
  const addInput = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const picksSection = useRef<HTMLDivElement>(null);
  const findActions = useRef<HTMLDivElement>(null);
  const focusedPicks = useRef(false);
  const [showPicks, setShowPicks] = useState(focusPicks || selectedIngredients.length > 0);
  const undoFocus = useRef<{ stockId: string; preventScroll: boolean } | null>(null);
  const management = useRef<HTMLDetailsElement>(null);
  const returnFromMove = useRef(false);
  const detailsTrigger = useRef<HTMLElement | null>(null);
  const [details, setDetails] = useState<{ key: string; name: string; focusStockId?: string } | null>(null);
  const [detailsFocusRequest, setDetailsFocusRequest] = useState(0);
  const [revealingBatch, setRevealingBatch] = useState<{ id: string } | null>(null);
  const [moving, setMoving] = useState<PantryStock[] | null>(null);
  const disclosureContext = JSON.stringify([filter, search, focusId, focusRequest, addedIds, storage]);
  const [allExpanded, setAllExpanded] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<{ context: string; values: Record<string, boolean> }>({ context: disclosureContext, values: {} });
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

  useEffect(() => {
    if (!revealingBatch) return;
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById(`pantry-row-${revealingBatch.id}`);
      row?.scrollIntoView({ block: "center", behavior: "instant" });
      row?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [revealingBatch]);

  const { attentionIds, amountIds, reviewButton, amountsButton, startReview, review, closeEditor } = usePantryReview({
    pantry, meals, week, today, heading, setNotice: setLocalNotice,
    openEditor(stock) {
      setGroupExpanded(canonicalIngredient(stock.name), true);
      setEditing({ snapshot: { ...stock }, version: 0 });
    },
    dismissEditor: () => setEditing(null),
  });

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
          <p>{attentionIds.size ? `${attentionIds.size} ${attentionIds.size === 1 ? "batch to review" : "batches to review"}` : "No batches currently need review"} across your full pantry, including batches hidden by search or filters.</p>
          <p className="quantity-note">Past entered dates and unit mismatches affecting saved dinners in {weekLabel}. Dates are planning reminders, not a food-safety assessment.</p>
          {amountIds.size > 0 && <p className="pantry-optional-amounts">{amountIds.size} {amountIds.size === 1 ? "batch has" : "batches have"} an unknown amount. Adding amounts is optional and improves shopping estimates.</p>}</div>
        <div className="pantry-review-actions"><button ref={reviewButton} className="primary-button" type="button" disabled={!attentionIds.size} onClick={() => startReview("attention")}>Review pantry</button>
          {amountIds.size > 0 && <button ref={amountsButton} className="text-button" type="button" onClick={() => startReview("amounts")}>Add amounts for better shopping estimates</button>}</div>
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
              const amount = pantryAmountDetails(item.measure, item.name);
              const eligibility = pantryStockEligibility(item, today);
              const planning = reservations.byId.get(item.id);
              const rowId = `${id}-batch-${encodeURIComponent(item.id)}`;
              return <div className="unified-pantry-item pantry-batch-row" key={item.id} id={`pantry-row-${item.id}`}
                onFocusCapture={() => setPin(current => current?.id === item.id && current.context === context ? current : { id: item.id, order: displayed.map(stock => stock.id), context })}>
                <div className="pantry-batch-identity"><strong>{item.name}</strong><small>{pantryLocationLabel(item.location)}, batch {full.batches.findIndex(stock => stock.id === item.id) + 1} of {full.batches.length}</small>
                  {addedIds.includes(item.id) && <span className="pantry-new-batch">Just added</span>}</div>
                <PantryBatchField preview={preview} stock={item} field="measure" command={command} descriptionId={`${rowId}-amount`} />
                <PantryBatchField preview={preview} stock={item} field="useBy" command={command} descriptionId={`${rowId}-date`} />
                <div className="pantry-batch-notes">
                  <p id={`${rowId}-amount`}>{amount.explanation}</p>
                  {Boolean(item.zestedCount) && <p>{formatMeasure(item.zestedCount!, "count")} already zested and available for juice.</p>}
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
    {editing && <PantryBatchEditor preview={preview} key={`${editing.snapshot.id}:${editing.version}`} snapshot={editing.snapshot} current={pantry.find(stock => stock.id === editing.snapshot.id)} command={command} recordChange={rememberChange}
      initialMode={editing.mode} onApplied={details ? finishDetailsAction : undefined}
      close={closeEditor} done={message => { setLocalNotice(message); closeEditor(); }}
      review={review}
      reload={() => { const current = pantry.find(stock => stock.id === editing.snapshot.id); if (current) setEditing({ snapshot: { ...current }, version: editing.version + 1, mode: editing.mode }); }} />}
  </div>;
}
