"use client";

import { useEffect, useRef, useState } from "react";
import { useAppSession } from "../lib/app-session";
import { COOKING_SESSION_KEY, parseCookingSession, type CookingSession } from "../lib/cooking-session";
import type { KitchenCommandResult } from "../lib/kitchen-command-types";
import { ingredientMeasureText, mealAmountLabel, resolvedMealIngredients } from "../lib/quantities";
import type { useKitchen } from "../lib/use-kitchen";
import { dateLabel } from "../lib/date-label";
import type { PlannedMeal } from "../lib/kitchen-types";
import { sourceLabel } from "../lib/recipe-presentation";
import type { Recipe } from "../lib/recipe-types";
import type { RecipeUpdatePreviewResponse } from "../lib/recipe-update-contract";
import { Modal } from "./Modal";

function Attribution({ label, recipe }: { label: string; recipe: Recipe }) {
  return <div>
    <strong>{label}</strong> · <a href={recipe.sourceUrl} target="_blank" rel="noreferrer">{sourceLabel(recipe)}</a>
    {recipe.source.licenseUrl ? <> · <a href={recipe.source.licenseUrl} target="_blank" rel="noreferrer">{recipe.source.licenseId || "License"}</a></>
      : recipe.source.licenseId && " · " + recipe.source.licenseId}
    {recipe.source.attributionText && <small>{recipe.source.attributionText}</small>}
  </div>;
}

type Changes = Extract<RecipeUpdatePreviewResponse, { status: "changed" }>;

function portions(meal: PlannedMeal) {
  return meal.servings ? meal.servings + (meal.servings === 1 ? " serving" : " servings")
    : meal.batches + (meal.batches === 1 ? " batch" : " batches");
}

function AmountReview({ meal, next }: { meal: PlannedMeal; next: PlannedMeal }) {
  const saved = resolvedMealIngredients(meal);
  const adjusted = new Set([...(meal.personalAmountIndices ?? []), ...Object.keys(meal.ingredientOverrides).map(Number)]);
  const samePortions = portions(meal) === portions(next);
  const sameYield = meal.baseServings === next.baseServings;
  return <>
    <h3>Dinner amounts</h3>
    <p>{samePortions ? portions(meal) : portions(meal) + " → " + portions(next)}
      {" · Recipe yield "}{meal.baseServings ?? "unknown"}{!sameYield && " → " + (next.baseServings ?? "unknown")}</p>
    {!sameYield && <p>The catalog yield replaces your saved yield. Check the new portion amounts below.</p>}
    {adjusted.size > 0 && <>
      <p>These amounts will be removed from this dinner. Your personal defaults stay saved separately.</p>
      <ul>{[...adjusted].map(i => saved[i] && <li key={i}>{saved[i].name} · {ingredientMeasureText(saved[i])} · {mealAmountLabel(meal, i)}</li>)}</ul>
    </>}
    {meal.citrusChoices?.map(choice => <p key={choice.fruit}>Review your {choice.fruit} choice again after replacement.</p>)}
    {meal.chickpeaChoices?.map(choice => <p key={choice.ingredientIndex}>Choose the chickpea form again after replacement. Saved form · {choice.form}.</p>)}
    <h3>New dinner · {next.title}</h3>
    <ul>{resolvedMealIngredients(next).map((row, i) =>
      <li key={i}>{row.name} · {ingredientMeasureText(row) || "Amount unspecified"}{row.needsReview && " · Check amount"}</li>)}</ul>
    <p className="quantity-note">Other dinners and Pantry stock stay the same.</p>
  </>;
}

function Comparison({ result, reviewing }: { result: Changes; reviewing?: PlannedMeal }) {
  const { comparison: { saved, current, changes }, shoppingDelta } = result;
  return <>
    {reviewing ? <AmountReview meal={reviewing} next={result.replacement} /> : <>
      <h3>Recipe changes</h3>
      <dl className="recipe-changes">{changes.map(({ label, before, after }, index) =>
        <div key={index}>
          <dt>{label}</dt>
          <dd><span>Saved</span>{before ?? "None"}</dd>
          <dd><span>Catalog</span>{after ?? "None"}</dd>
        </div>)}</dl>
    </>}
    <h3>Weekly Shopping</h3>
    {shoppingDelta.length ? <ul className="recipe-shopping">{shoppingDelta.map(item =>
      <li key={item.key}><strong>{item.name}</strong> · {item.before ?? "None"} → {item.after ?? "None"}
        {item.needsReview ? " · Check amount" : item.added ? " · " + item.added + " more" : ""}
      </li>)}</ul> : <p>No change to the weekly list.</p>}
    <h3>Sources</h3>
    <Attribution label="Saved" recipe={saved} />
    <Attribution label="Catalog" recipe={current} />
  </>;
}

function usesDinner(session: CookingSession | null, meal: PlannedMeal) {
  return session?.plannedMeal ? session.plannedMeal.id === meal.id : session?.recipe.id === meal.recipeId;
}

export function RecipeUpdate({ meal, kitchen, session, onSaved }: {
  meal: PlannedMeal;
  kitchen: Pick<ReturnType<typeof useKitchen>, "getRevision" | "state" | "isCurrent" | "saveState" | "refreshSavedKitchen">;
  session: CookingSession | null;
  onSaved: () => void;
}) {
  const { fetch: kitchenFetch, local, storageKey } = useAppSession();
  const revision = kitchen.saveState === "saved" ? kitchen.getRevision() : null;
  const [commandId, setCommandId] = useState<string | null>(null);
  const [phase, setPhase] = useState<"ready" | "saving" | "uncertain" | "expired" | "blocked">("ready");
  const submitting = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const [proposal, setProposal] = useState<RecipeUpdatePreviewResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const stale = openedAt !== revision;
  const { date, id } = meal;

  useEffect(() => {
    if (openedAt === null || stale) return;
    const controller = new AbortController();
    async function preview() {
      const response = await kitchenFetch("/api/kitchen/recipe-update/preview", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ date, expectedMealId: id, expectedRevision: openedAt, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (response.status === 409 && !controller.signal.aborted) {
        setPhase("expired");
        return;
      }
      if (!response.ok) throw new Error();
      const data: RecipeUpdatePreviewResponse = await response.json();
      if (!controller.signal.aborted) setProposal(data);
    }
    void preview().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [date, id, kitchenFetch, openedAt, stale]);

  const cooking = usesDinner(session, meal) || phase === "blocked";
  const changed = proposal?.status === "changed" && !stale && phase !== "expired" ? proposal : null;
  const canReplace = Boolean(changed?.review) && !meal.locked && !cooking;
  const saving = phase === "saving";
  const uncertain = phase === "uncertain";

  function startReview() {
    setCommandId(crypto.randomUUID());
    body.current?.scrollTo(0, 0);
    title.current?.focus();
  }

  async function confirm() {
    const review = changed?.review;
    if (!changed || !canReplace || !review || !commandId || submitting.current) return;
    submitting.current = true;
    setPhase("saving");
    const save = async () => {
      // Check scoped storage under the same lock used to start a cooking
      // session. The other tab's storage event may still be in flight.
      if (!kitchen.isCurrent(kitchen.state) || kitchen.getRevision() !== review.expectedRevision) {
        setPhase("expired");
        return;
      }
      let stored;
      try { stored = local.getItem(COOKING_SESSION_KEY); }
      catch { setPhase("blocked"); return; }
      const progress = parseCookingSession(stored);
      if ((stored && !progress) || usesDinner(progress, meal)) { setPhase("blocked"); return; }
      const response = await kitchenFetch("/api/kitchen/recipe-update/apply", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ review, commandId }), signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)) {
          setPhase("expired");
          void kitchen.refreshSavedKitchen();
          return;
        }
        throw new Error();
      }
      const receipt: KitchenCommandResult = await response.json();
      if (!receipt.applied || receipt.commandId !== commandId || receipt.document.revision !== review.expectedRevision + 1) throw new Error();
      const current = await kitchen.refreshSavedKitchen();
      if (!current || current.revision < receipt.document.revision) throw new Error();
      if (current.state?.meals[date]?.id === changed.replacement.id) onSaved();
      else setPhase("expired");
    };
    try {
      if (navigator.locks) await navigator.locks.request(storageKey(COOKING_SESSION_KEY), save);
      else await save();
    } catch {
      // The receipt may have been lost after the kitchen committed.
      setPhase("uncertain");
    } finally { submitting.current = false; }
  }

  function close() {
    if (submitting.current) return;
    if (uncertain || phase === "expired" || failed) void kitchen.refreshSavedKitchen();
    setCommandId(null);
    setPhase("ready");
    setOpenedAt(null);
    setProposal(null);
    setFailed(false);
  }

  return <>
    <button type="button" className="text-button" ref={trigger} disabled={revision === null}
      onClick={() => setOpenedAt(revision)}>Compare with catalog</button>
    {openedAt !== null && <Modal className="kitchen-modal-backdrop recipe-update-backdrop" labelledBy="recipe-update-title"
      close={close} initialFocus={title} returnFocus={trigger}>
      <section className="panel kitchen-modal pantry-import-modal recipe-update">
        <header>
          <h2 id="recipe-update-title" tabIndex={-1} ref={title}>{commandId ? "Review replacement" : "Compare recipes"}</h2>
          <p>{meal.title} · {dateLabel(meal.date)}</p>
        </header>
        <div className="pantry-import-rows" ref={body} role="region" aria-label="Recipe comparison" tabIndex={0}>
          {stale || phase === "expired" ? <p role="alert">The kitchen or catalog changed. Close and compare again before replacing this dinner.</p>
            : failed ? <p role="alert">Couldn’t verify this dinner. Refresh your kitchen and reopen the comparison.</p>
            : !proposal ? <p role="status">Checking the approved catalog…</p>
            : proposal.status === "changed" ? <>
              {proposal.blocked ? <p role="status">{proposal.blocked}</p>
                : cooking && <p role="status">{phase === "blocked" ? "Check cooking progress in this browser before replacing this dinner."
                  : "Cooking is in progress. Choose Resume cooking to continue your saved method. Finish or discard that session before replacing the recipe."}</p>}
              <Comparison result={proposal} reviewing={commandId ? meal : undefined} />
            </>
            : proposal.status === "unchanged" ? <p role="status">The cooking details match the catalog.</p>
            : <p role="status">No approved version is available for comparison.</p>}
          <p className="quantity-note">Choose Recipe details on your dinner to read the saved directions.</p>
        </div>
        <footer>
          {saving && <p role="status">Saving your reviewed dinner…</p>}
          {uncertain && <p role="alert">Save unconfirmed. Retry to check the same update or close to refresh your dinner.</p>}
          <div className="modal-actions">
            <button type="button" className="secondary-button" disabled={saving} onClick={close}>
              {uncertain || stale || phase === "expired" ? "Close" : "Keep saved recipe"}
            </button>
            {canReplace && (commandId
              ? <button type="button" className="primary-button" disabled={saving} onClick={() => void confirm()}>{uncertain ? "Retry save" : "Replace recipe"}</button>
              : <button type="button" className="primary-button" onClick={startReview}>Review replacement</button>)}
          </div>
        </footer>
      </section>
    </Modal>}
  </>;
}
