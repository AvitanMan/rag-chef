"use client";

import { useEffect, useRef, useState } from "react";
import { useAppSession } from "../lib/app-session";
import { parseKitchenBackup, serializeKitchenBackup, type KitchenBackup } from "../lib/kitchen-backup";
import { compareKitchens } from "../lib/kitchen-recovery";
import type { CookingProfile, KitchenState } from "../lib/kitchen-types";

export type BackupProps = {
  profile: CookingProfile;
  currentKitchen: KitchenState;
  revision: number;
  canRestore: boolean;
  restoreBackup: (state: KitchenState, revision: number, signal: AbortSignal) => boolean | Promise<boolean | "unchanged">;
};

const reviewAgain = "The kitchen or your access changed. Choose the file again to review the current kitchen.";

export function KitchenBackupPanel({ profile, currentKitchen, revision, canRestore, restoreBackup }: BackupProps) {
  const { session, revalidateBackup } = useAppSession();
  const hosted = session.mode === "hosted";
  const scope = hosted ? JSON.stringify([session.user?.id, session.household?.id, session.household?.role, session.household?.name, revision]) : "";
  const [review, setReview] = useState<{ backup: KitchenBackup; scope: string } | null>(null);
  const [restoreError, setRestoreError] = useState("");
  const [backupExportError, setBackupExportError] = useState("");
  const [reviewedProfile, setReviewedProfile] = useState("");
  const [busy, setBusy] = useState(false);
  const [restoreResult, setRestoreResult] = useState("");
  const backupRead = useRef(0);
  const action = useRef<AbortController | null>(null);
  useEffect(() => () => { ++backupRead.current; action.current?.abort(); }, []);
  const stale = review && review.scope !== scope;
  const restorePreview = stale ? null : review?.backup;
  const restoreProfile = hosted ? profile : restorePreview?.state.cookingProfile ?? profile;
  const restoreProfileKey = JSON.stringify(restoreProfile);
  const changes = restorePreview && compareKitchens(currentKitchen, restorePreview.state);

  async function exportBackup() {
    if (action.current) return;
    const controller = action.current = new AbortController();
    setBusy(true);
    setBackupExportError("");
    try {
      const text = serializeKitchenBackup(currentKitchen);
      if (!await revalidateBackup() || controller.signal.aborted) {
        setBackupExportError("Could not verify access. Check your household and try exporting again.");
        return;
      }
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = "rag-chef-kitchen-backup.json";
        link.click();
      } finally { URL.revokeObjectURL(url); }
    } catch (error) {
      setBackupExportError(!hosted && error instanceof Error ? error.message : "Could not export the backup. Check your kitchen and retry.");
    } finally { action.current = null; setBusy(false); }
  }

  async function readBackup(file: File | undefined) {
    const readId = ++backupRead.current;
    setReview(null);
    setRestoreError("");
    setRestoreResult("");
    setReviewedProfile("");
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error("This backup exceeds the 2 MB kitchen limit.");
      const backup = parseKitchenBackup(await file.text());
      if (readId === backupRead.current) setReview({ backup, scope });
    } catch (error) {
      if (readId === backupRead.current) setRestoreError(error instanceof Error ? error.message : "This backup could not be read.");
    }
  }

  async function applyBackup() {
    if (action.current || !restorePreview || !canRestore || reviewedProfile !== restoreProfileKey) return;
    const controller = action.current = new AbortController();
    setBusy(true);
    setReview(null);
    setReviewedProfile("");
    try {
      if (!await revalidateBackup() || controller.signal.aborted) {
        setRestoreError(reviewAgain);
        return;
      }
      const applied = await restoreBackup({ ...restorePreview.state, cookingProfile: restoreProfile }, revision, controller.signal);
      if (applied === "unchanged") setRestoreResult("The backup matches this kitchen. No changes were needed.");
      else if (applied) setRestoreResult("Backup restored. Find the previous kitchen under “Before restore” in the recovery panel.");
      else setRestoreError(hosted
        ? "Restore could not be confirmed. Check your connection, storage and current kitchen. Choose the file again for a fresh review."
        : "Restore could not start. Finish any save or conflict and check browser storage before retrying.");
    } finally { action.current = null; setBusy(false); }
  }

  return (
    <section className="panel settings-panel wide-panel">
      <h2>Kitchen backup</h2><p>Plans, pantry amounts, personal recipe amounts, favorites, and cooking preferences save automatically {hosted ? "in your shared kitchen" : "on this Mac"}.</p>
      {hosted && <p>Household · {session.household?.name}</p>}
      <button className="secondary-button" disabled={busy} onClick={exportBackup}>Export backup</button>
      {busy && hosted && <p role="status">Checking your household and kitchen…</p>}
      {backupExportError && <p role="alert">{backupExportError}</p>}
      <label className="backup-upload">Restore backup<input type="file" disabled={busy} accept="application/json,.json" aria-label="Restore backup file" onChange={(event) => { void readBackup(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} /></label>
      <p className="quantity-note">Restore replaces this kitchen. A recovery copy is preserved first. Recipe catalog and AI settings are separate.</p>
      {stale && <p role="alert">{reviewAgain}</p>}
      {restoreResult && <p role="status">{restoreResult}</p>}
      {restoreError && <p role="alert">{restoreError}</p>}
      {restorePreview && changes && <section className="restore-preview" role="region" aria-label="Backup preview">
        <h3>Review this backup</h3>
        {hosted && <p><strong>Restore to {session.household?.name}</strong> · Revision {revision}</p>}
        <p>Exported {new Date(restorePreview.exportedAt).toLocaleString()}</p>
        <p>Backup: {restorePreview.state.pantry.length} pantry {restorePreview.state.pantry.length === 1 ? "row" : "rows"}, {Object.keys(restorePreview.state.meals).length} dinners, {restorePreview.state.favoriteRecipeIds?.length ?? 0} favorites, {Object.keys(restorePreview.state.personalRecipeAmounts ?? {}).length} personal amount sets</p>
        <p>Current kitchen: {currentKitchen.pantry.length} pantry {currentKitchen.pantry.length === 1 ? "row" : "rows"}, {Object.keys(currentKitchen.meals).length} dinners, {currentKitchen.favoriteRecipeIds?.length ?? 0} favorites, {Object.keys(currentKitchen.personalRecipeAmounts ?? {}).length} personal amount sets</p>
        <p>Pantry rows · {changes.pantryAdded} added, {changes.pantryRemoved} removed, {changes.pantryChanged} changed.</p>
        <p>{changes.personalAmountsChanged} personal amount sets changed. Older backups without personal amounts restore an empty set.</p>
        <p>{changes.shoppingCyclesChanged} purchase cycles and {changes.shoppingPurchasesChanged} purchase receipts changed. These records control repeat purchases and purchase undo.</p>
        <p>Amounts, favorites, cooked records, shopping checks, and purchase history will be replaced with the backup’s values.</p>
        <h4>Cooking preferences after restore</h4>
        {hosted && <p role="status">Your household’s current cooking preferences will be kept. The owner can edit them in How you cook.</p>}
        {!hosted && !restorePreview.state.cookingProfile && <p role="status">This older backup has no cooking preferences. Your current preferences will be kept. Review them before restoring.</p>}
        <p>Allergies: {restoreProfile.allergies.join(", ") || "None entered"}. Diet: {restoreProfile.diet}. Equipment: {restoreProfile.equipment.join(", ") || "None selected"}.</p>
        <p>Dislikes: {restoreProfile.dislikes.join(", ") || "None entered"}. Skill: {restoreProfile.skillLevel}. Budget: {restoreProfile.budget}.</p>
        <label><input type="checkbox" disabled={busy} checked={reviewedProfile === restoreProfileKey} onChange={event => setReviewedProfile(event.target.checked ? restoreProfileKey : "")} />I reviewed the cooking preferences, including allergies and equipment.</label>
        <div className="modal-actions"><button className="secondary-button" disabled={busy} onClick={() => { ++backupRead.current; setReview(null); setReviewedProfile(""); }}>Cancel restore</button>
          <button className="primary-button" disabled={busy || !canRestore || reviewedProfile !== restoreProfileKey} onClick={applyBackup}>Replace kitchen with backup</button>
        </div>
      </section>}
    </section>
  );
}
