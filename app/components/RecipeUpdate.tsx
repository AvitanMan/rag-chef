"use client";

import { useEffect, useRef, useState } from "react";
import { useAppSession } from "../lib/app-session";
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

function Comparison({ result }: { result: Changes }) {
  const { comparison: { saved, current, changes }, shoppingDelta } = result;
  return <>
    <h3>Recipe changes</h3>
    <dl className="recipe-changes">{changes.map(({ label, before, after }, index) =>
      <div key={index}>
        <dt>{label}</dt>
        <dd><span>Saved</span>{before ?? "None"}</dd>
        <dd><span>Catalog</span>{after ?? "None"}</dd>
      </div>)}</dl>
    <h3>Weekly Shopping</h3>
    {shoppingDelta.length ? <ul className="recipe-shopping">{shoppingDelta.map(item =>
      <li key={item.key}><strong>{item.name}</strong> · {item.before ?? "None"} → {item.after ?? "None"}
        {item.needsReview ? " · Check amount" : item.added ? " · " + item.added + " more" : ""}
      </li>)}</ul> : <p>No change to the weekly list.</p>}
    <h3>Sources</h3>
    <Attribution label="Saved" recipe={saved} />
    <Attribution label="Catalog" recipe={current} />
    {result.blocked && <p role="status">{result.blocked}</p>}
  </>;
}

export function RecipeUpdate({ meal, revision }: { meal: PlannedMeal; revision: number | null }) {
  const { fetch: kitchenFetch } = useAppSession();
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
      if (!response.ok) throw new Error();
      const data: RecipeUpdatePreviewResponse = await response.json();
      if (!controller.signal.aborted) setProposal(data);
    }
    void preview().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [date, id, kitchenFetch, openedAt, stale]);

  function close() {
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
          <h2 id="recipe-update-title" tabIndex={-1} ref={title}>Compare recipes</h2>
          <p>{meal.title} · {dateLabel(meal.date)}</p>
        </header>
        <div className="pantry-import-rows" role="region" aria-label="Recipe comparison" tabIndex={0}>
          {stale || failed ? <p role="alert">Couldn’t verify this dinner. Check your connection and reopen the comparison.</p>
            : !proposal ? <p role="status">Checking the approved catalog…</p>
            : proposal.status === "changed" ? <Comparison result={proposal} />
            : proposal.status === "unchanged" ? <p role="status">The cooking details match the catalog.</p>
            : <p role="status">No approved version is available for comparison.</p>}
          <p className="quantity-note">Choose Recipe details on your dinner to read the saved directions.</p>
        </div>
        <footer><div className="modal-actions">
          <button type="button" className="secondary-button" onClick={close}>Keep saved recipe</button>
        </div></footer>
      </section>
    </Modal>}
  </>;
}
