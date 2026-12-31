"use client";

import { KitchenBackupPanel, type BackupProps } from "./KitchenBackupPanel";
import { useAppSession } from "../lib/app-session";
import type { CookingProfile } from "../lib/kitchen-types";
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
  sources,
  ...backup
}: Omit<BackupProps, "profile"> & {
  profile: CookingProfile;
  setProfile: (profile: CookingProfile) => void;
  settings: AISettings;
  setSettings: (settings: AISettings) => void;
  connectionStatus: string;
  connectionDetails: string[];
  testConnection: () => void;
  sources: Recipe["source"][];
}) {
  const { session } = useAppSession();
  const hosted = session.mode === "hosted";
  const canEditProfile = !hosted || session.household?.role === "owner";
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
      <KitchenBackupPanel {...backup} profile={profile} />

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
