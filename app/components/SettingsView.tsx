"use client";

import { useEffect, useRef, useState } from "react";
import { useAppSession } from "../lib/app-session";
import { parseKitchenBackup } from "../lib/kitchen-backup";
import { compareKitchens } from "../lib/kitchen-recovery";
import type { CookingProfile, KitchenState } from "../lib/kitchen-types";
import type { Recipe } from "../lib/recipe-types";
import type { AISettings } from "../lib/use-chef-connection";
import { HouseholdSettings } from "./HouseholdSettings";
import { IngredientChips } from "./IngredientChips";

export type { AISettings };

export function SettingsView({
  profile,
  setProfile,
  settings,
  setSettings,
  connectionStatus,
  connectionDetails,
  testConnection,
  exportBackup,
  backupExportError,
  restoreBackup,
  canRestore,
  currentKitchen,
  sources,
}: {
  profile: CookingProfile;
  setProfile: (profile: CookingProfile) => void;
  settings: AISettings;
  setSettings: (settings: AISettings) => void;
  connectionStatus: string;
  connectionDetails: string[];
  testConnection: () => void;
  exportBackup: () => void;
  backupExportError: string;
  restoreBackup: (state: KitchenState) => boolean;
  canRestore: boolean;
  currentKitchen: KitchenState;
  sources: Recipe["source"][];
}) {
  const { session } = useAppSession();
  const hosted = session.mode === "hosted";
  const canEditProfile = !hosted || session.household?.role === "owner";
  const [restorePreview, setRestorePreview] = useState<ReturnType<typeof parseKitchenBackup> | null>(null);
  const [restoreError, setRestoreError] = useState("");
  const [reviewedProfile, setReviewedProfile] = useState("");
  const backupRead = useRef(0);
  useEffect(() => () => { ++backupRead.current; }, []);
  const restoreProfile = canEditProfile ? restorePreview?.state.cookingProfile ?? profile : profile;
  const restoreProfileKey = JSON.stringify([restorePreview, restoreProfile]);
  async function readBackup(file: File | undefined) {
    const readId = ++backupRead.current;
    setRestorePreview(null);
    setRestoreError("");
    setReviewedProfile("");
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error("This backup exceeds the 2 MB kitchen limit.");
      const preview = parseKitchenBackup(await file.text());
      if (readId === backupRead.current) setRestorePreview(preview);
    } catch (error) {
      if (readId === backupRead.current) setRestoreError(error instanceof Error ? error.message : "This backup could not be read.");
    }
  }
  return (
    <div className="settings-grid">
      <section className="panel settings-panel wide-panel" id="kitchen-preferences">
        <div className="section-heading"><div><h2>How you cook</h2><p>Cooking preferences save with your kitchen and backups. Allergies are filtered before a recipe reaches the model.</p></div></div>
        {!canEditProfile && <p role="status">Only the kitchen owner can change shared cooking preferences. Ask the owner to update allergies and equipment.</p>}
        <fieldset className="form-grid" disabled={!canEditProfile}>
          <IngredientChips label="Allergies" values={profile.allergies} onChange={(allergies) => setProfile({ ...profile, allergies })} />
          <label>Diet<select value={profile.diet} onChange={(event) => setProfile({ ...profile, diet: event.target.value })}><option>No restriction</option><option>Vegetarian</option><option>Vegan</option><option>Gluten-free</option><option>Low-carb</option></select><small>Known conflicts are hidden. Unreviewed recipes stay visible as “Diet not verified.”</small></label>
          <fieldset className="equipment-options"><legend>Available equipment</legend>{["Oven", "Stovetop", "Microwave", "Blender", "Slow cooker", "Pressure cooker", "Air fryer", "Grill"].map((equipment) => <label key={equipment}><input type="checkbox" checked={profile.equipment.includes(equipment)} onChange={(event) => setProfile({ ...profile, equipment: event.target.checked ? [...profile.equipment, equipment] : profile.equipment.filter((item) => item !== equipment) })} />{equipment}</label>)}<small>Known required appliances must be selected. Unknown equipment stays visible.</small></fieldset>
          <IngredientChips label="Dislikes" values={profile.dislikes} onChange={(dislikes) => setProfile({ ...profile, dislikes })} />
          <details className="wide secondary-preferences"><summary>More cooking preferences</summary><div className="form-grid">
          <label>Skill level<select value={profile.skillLevel} onChange={(event) => setProfile({ ...profile, skillLevel: event.target.value })}><option>New cook</option><option>Confident beginner</option><option>Experienced home cook</option></select></label>
          <label>Budget<select value={profile.budget} onChange={(event) => setProfile({ ...profile, budget: event.target.value })}><option>Low</option><option>Medium</option><option>Flexible</option></select></label>
          </div></details>
        </fieldset>
      </section>

      {hosted && <HouseholdSettings />}
      <section className="panel settings-panel wide-panel">
        <h2>Kitchen backup</h2><p>Plans, pantry amounts, personal recipe amounts, favorites, and cooking preferences save automatically {hosted ? "in your shared kitchen" : "on this Mac"}.</p>
        <button className="secondary-button" onClick={exportBackup}>Export backup</button>
        {backupExportError && <p role="alert">{backupExportError}</p>}
        <label className="backup-upload">Restore backup<input type="file" accept="application/json,.json" aria-label="Restore backup file" onChange={(event) => { void readBackup(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} /></label>
        <p className="quantity-note">Restore replaces this kitchen. A recovery copy is preserved first. Recipe catalog and AI settings are separate.</p>
        {restoreError && <p role="alert">{restoreError}</p>}
        {restorePreview && <section className="restore-preview" role="region" aria-label="Backup preview">
          <h3>Review this backup</h3><p>Exported {new Date(restorePreview.exportedAt).toLocaleString()}</p>
          <p>Backup: {restorePreview.state.pantry.length} pantry rows, {Object.keys(restorePreview.state.meals).length} dinners, {restorePreview.state.favoriteRecipeIds?.length ?? 0} favorites, {Object.keys(restorePreview.state.personalRecipeAmounts ?? {}).length} personal amount sets</p>
          <p>Current kitchen: {currentKitchen.pantry.length} pantry rows, {Object.keys(currentKitchen.meals).length} dinners, {currentKitchen.favoriteRecipeIds?.length ?? 0} favorites, {Object.keys(currentKitchen.personalRecipeAmounts ?? {}).length} personal amount sets</p>
          <p>{compareKitchens(currentKitchen, restorePreview.state).personalAmountsChanged} personal amount sets changed. Older backups without personal amounts restore an empty set.</p>
          <p>{compareKitchens(currentKitchen, restorePreview.state).shoppingCyclesChanged} purchase cycles and {compareKitchens(currentKitchen, restorePreview.state).shoppingPurchasesChanged} purchase receipts changed. These records control repeat purchases and purchase undo.</p>
          <p>Amounts, favorites, cooked records, shopping checks, and purchase history will be replaced with the backup’s values.</p>
          <h4>Cooking preferences after restore</h4>
          {!canEditProfile && <p role="status">Your household’s current cooking preferences will be kept. Only the kitchen owner can restore different preferences.</p>}
          {!restorePreview.state.cookingProfile && <p role="status">This older backup has no cooking preferences. Your current preferences will be kept. Review them before restoring.</p>}
          <p>Allergies: {restoreProfile.allergies.join(", ") || "None entered"}. Diet: {restoreProfile.diet}. Equipment: {restoreProfile.equipment.join(", ") || "None selected"}.</p>
          <p>Dislikes: {restoreProfile.dislikes.join(", ") || "None entered"}. Skill: {restoreProfile.skillLevel}. Budget: {restoreProfile.budget}.</p>
          <label><input type="checkbox" checked={reviewedProfile === restoreProfileKey} onChange={event => setReviewedProfile(event.target.checked ? restoreProfileKey : "")} />I reviewed the cooking preferences, including allergies and equipment.</label>
          <div className="modal-actions"><button className="secondary-button" onClick={() => { ++backupRead.current; setRestorePreview(null); setReviewedProfile(""); }}>Cancel restore</button>
            <button className="primary-button" disabled={!canRestore || reviewedProfile !== restoreProfileKey} onClick={() => {
              if (restoreBackup({ ...restorePreview.state, cookingProfile: restoreProfile })) { setRestorePreview(null); setRestoreError(""); }
              else setRestoreError("Restore could not start. Finish any save or conflict and check browser storage before retrying.");
            }}>Replace kitchen with backup</button>
          </div>
        </section>}
      </section>

      {hosted ? <section className="panel settings-panel"><h2>Chef in your shared kitchen</h2><p>Browse recipes, plan dinners, and manage pantry and shopping together. Chef can use saved recipe and kitchen facts. AI model connections are not enabled for shared kitchens yet.</p></section> : <section className="panel settings-panel">
        <div className="section-heading"><div><h2>AI settings</h2><p>Choose where Chef answers are generated. Recipe search stays local.</p></div></div>
        <div className="provider-grid" role="group" aria-label="Chef provider">
          <button className={`provider-card ${settings.provider === "ollama" ? "selected" : ""}`} aria-pressed={settings.provider === "ollama"} onClick={() => setSettings({ ...settings, provider: "ollama" })}><strong>Ollama</strong><small>Runs privately on this Mac</small></button>
          <button className={`provider-card ${settings.provider === "openai" ? "selected" : ""}`} aria-pressed={settings.provider === "openai"} onClick={() => setSettings({ ...settings, provider: "openai" })}><strong>OpenAI</strong><small>Cloud service, API key required</small></button>
        </div>
        <label className="model-field">Model<input value={settings.provider === "ollama" ? settings.ollamaModel : settings.openaiModel} onChange={(event) => setSettings(settings.provider === "ollama" ? { ...settings, ollamaModel: event.target.value } : { ...settings, openaiModel: event.target.value })} /></label>
        <div className="connection-row"><button className="secondary-button" onClick={testConnection}>Test connection</button><span role="status">{connectionStatus || "Not tested"}</span></div>
        {connectionDetails.length > 0 && <ul aria-label="Chef capabilities">{connectionDetails.map((detail, index) => <li key={index}>{detail}</li>)}</ul>}
      </section>}

      <details className="panel settings-panel wide-panel settings-sources">
        <summary>Where recipes come from</summary>
        <div className="source-list">
          {sources.map((source) => <div key={source.name}><div><strong>{source.name}</strong><small>{source.licenseId || "Prototype-approved, attributed"}</small></div><b>Cataloged</b></div>)}
          {!sources.length && <p>Load the recipe collection to see its sources.</p>}
        </div>
      </details>
    </div>
  );
}
