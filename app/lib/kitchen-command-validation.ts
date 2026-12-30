import type { FillEmptyDaysApplyRequest, FillEmptyDaysPreviewRequest, FillEmptyDaysReview } from "./fill-empty-days-contract";
import type { KitchenCommand } from "./kitchen-commands";
import type { RecipeUpdateApplyRequest, RecipeUpdatePreviewRequest, RecipeUpdateReview } from "./recipe-update-contract";
import { EMPTY_KITCHEN, isChickpeaForm } from "./kitchen-types";
import { KitchenValidationError, MAX_KITCHEN_BODY_BYTES, measureInputProblem, pantryLocationInputProblem, validateCitrusChoice, validateCookingProfile, validateKitchenState } from "./kitchen-validation";

export const MAX_KITCHEN_COMMAND_BYTES = MAX_KITCHEN_BODY_BYTES;
type Entry = Record<string, unknown>;
const unsafeKeys = new Set(["__proto__", "constructor", "prototype"]);

export class KitchenCommandValidationError extends Error {
  constructor(message: string) { super(message); this.name = "KitchenCommandValidationError"; }
}
function invalid(message: string): never { throw new KitchenCommandValidationError(message); }
function object(value: unknown): Entry {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid("Expected an object.");
  const entry = value as Entry;
  if (Object.keys(entry).some(key => unsafeKeys.has(key))) invalid("Unsafe field name.");
  return entry;
}
function fields(value: Entry, required: string[], optional: string[] = []) {
  if (required.some(key => !Object.hasOwn(value, key)) || Object.keys(value).some(key => ![...required, ...optional].includes(key))) invalid("Missing or unknown command field.");
}
function text(value: unknown, maximum = 200, allowEmpty = false): asserts value is string {
  if (typeof value !== "string" || value.length > maximum || (!allowEmpty && !value.trim()) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) invalid("Invalid command text.");
}
function id(value: unknown) { text(value); if (unsafeKeys.has(value)) invalid("Unsafe identifier."); }
function nullableId(value: unknown) { if (value !== null) id(value); }
function bool(value: unknown) { if (typeof value !== "boolean") invalid("Expected a boolean."); }
function positive(value: unknown, maximum: number) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > maximum) invalid("Command amount is outside its allowed range.");
}
function date(value: unknown): asserts value is string {
  text(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) invalid("Expected a calendar date.");
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) invalid("Invalid calendar date.");
}
function timestamp(value: unknown) {
  text(value, 24);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) invalid("Expected a UTC ISO timestamp.");
  date(value.slice(0, 10));
  if (!Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) invalid("Invalid timestamp.");
}
function list(value: unknown, maximum: number, nonempty = true): unknown[] {
  if (!Array.isArray(value) || value.length > maximum || nonempty && !value.length) invalid("Invalid command list size.");
  return value;
}
function amount(value: unknown) {
  text(value, 160, true);
  const problem = measureInputProblem(value); if (problem) invalid(problem);
}
function pantry(value: unknown) { validateKitchenState({ ...EMPTY_KITCHEN, pantry: [value] }); }
function meals(value: unknown[]) {
  const entries = value.map(value => { const entry = object(value); date(entry.date); return [entry.date, entry] as const; });
  if (new Set(entries.map(([day]) => day)).size !== entries.length) invalid("Duplicate dinner date.");
  validateKitchenState({ ...EMPTY_KITCHEN, meals: Object.fromEntries(entries) });
}

/** Validate the public intent before consulting state or the durable retry ledger. */
export function parseKitchenCommand(value: unknown): KitchenCommand {
  try {
    const command = object(value);
    id(command.commandId);
    if (typeof command.expectedRevision !== "number" || !Number.isSafeInteger(command.expectedRevision) || command.expectedRevision < 0 || command.expectedRevision >= Number.MAX_SAFE_INTEGER) invalid("expectedRevision must be a nonnegative safe integer.");
    const shape = (required: string[], optional: string[] = []) => fields(command, ["commandId", "expectedRevision", "type", ...required], optional);
    switch (command.type) {
      case "ChangeDinnerAmounts": {
        shape(["date", "expectedMealId", "patch"]); date(command.date); id(command.expectedMealId);
        const patch = object(command.patch);
        fields(patch, [], ["baseServings", "servings", "batches", "ingredientOverrides", "expectedChickpeaBasis"]);
        if (!Object.keys(patch).length) invalid("An amount change is required.");
        for (const key of ["baseServings", "servings"] as const) if (Object.hasOwn(patch, key) && patch[key] !== null) positive(patch[key], 10_000);
        if (Object.hasOwn(patch, "batches")) positive(patch.batches, 1_000);
        if (Object.hasOwn(patch, "expectedChickpeaBasis")) {
          text(patch.expectedChickpeaBasis, 128);
          if (!Object.hasOwn(patch, "ingredientOverrides")) invalid("A chickpea amount edit requires ingredient overrides.");
        }
        if (Object.hasOwn(patch, "ingredientOverrides")) {
          const overrides = object(patch.ingredientOverrides);
          if (Object.keys(overrides).length > 200) invalid("Too many ingredient overrides.");
          for (const [key, value] of Object.entries(overrides)) { text(key); amount(value); }
        }
        break;
      }
      case "SetDinnerCitrusChoice":
        shape(["date", "expectedMealId", "fruit", "basis", "count", "today"]);
        date(command.date); id(command.expectedMealId); date(command.today);
        validateCitrusChoice({ fruit: command.fruit, basis: command.basis, count: command.count === "remove" ? null : command.count }, "citrus choice");
        break;
      case "SetDinnerChickpeaChoice":
        shape(["date", "expectedMealId", "ingredientIndex", "expectedBasis", "form"], ["useSavedAmount"]);
        date(command.date); id(command.expectedMealId); text(command.expectedBasis, 128);
        if (typeof command.ingredientIndex !== "number" || !Number.isInteger(command.ingredientIndex) || command.ingredientIndex < 0 || command.ingredientIndex >= 200) invalid("Invalid ingredient index.");
        if (!isChickpeaForm(command.form)) invalid("Choose a chickpea form offered by the recipe.");
        if (Object.hasOwn(command, "useSavedAmount")) bool(command.useSavedAmount);
        break;
      case "SetDinnerLocked": shape(["date", "expectedMealId", "locked"]); date(command.date); id(command.expectedMealId); bool(command.locked); break;
      case "PlaceDinner":
        shape(["meal", "expectedMealId"], ["today"]); nullableId(command.expectedMealId); meals([command.meal]);
        if (Object.hasOwn(command, "today")) date(command.today);
        break;
      case "CompleteDinner":
        shape(["date", "expectedMealId", "expectedFingerprint", "deductStock", "occurredAt", "today"]);
        date(command.date); id(command.expectedMealId); text(command.expectedFingerprint, MAX_KITCHEN_COMMAND_BYTES); bool(command.deductStock); timestamp(command.occurredAt); date(command.today); break;
      case "UndoDinner": shape(["date", "expectedMealId", "expectedCompletionId"]); date(command.date); id(command.expectedMealId); nullableId(command.expectedCompletionId); break;
      case "RecordPurchase": {
        shape(["week", "today", "drafts", "occurredAt"]); date(command.week); date(command.today); timestamp(command.occurredAt);
        const drafts = list(command.drafts, 500); const ids = new Set(), keys = new Set();
        for (const value of drafts) {
          const draft = object(value); fields(draft, ["key", "name", "measure", "pantryId"], ["useBy", "cycleId", "location"]);
          text(draft.key, 500); text(draft.name); amount(draft.measure); id(draft.pantryId);
          if (!draft.key.startsWith(`${command.week}:`) || ids.has(draft.pantryId) || keys.has(draft.key)) invalid("Invalid or duplicate purchase item.");
          ids.add(draft.pantryId); keys.add(draft.key);
          if (Object.hasOwn(draft, "useBy") && draft.useBy !== "") date(draft.useBy);
          if (Object.hasOwn(draft, "cycleId")) id(draft.cycleId);
          if (Object.hasOwn(draft, "location") && (draft.location === undefined || pantryLocationInputProblem(draft.location))) invalid("Invalid storage location.");
        }
        break;
      }
      case "UndoPurchase": shape(["purchaseId"]); id(command.purchaseId); break;
      case "ReplacePantryBatch": shape(["snapshot", "replacement"]); pantry(command.snapshot); pantry(command.replacement); if (object(command.snapshot).id !== object(command.replacement).id) invalid("A correction must retain the batch ID."); break;
      case "UndoPantryBatch": {
        shape(["change"]); const change = object(command.change); fields(change, ["before", "after"]); pantry(change.before); pantry(change.after);
        if (object(change.before).id !== object(change.after).id) invalid("An undo must retain the batch ID."); break;
      }
      case "AddPantryBatches": shape(["batches"]); list(command.batches, 500); validateKitchenState({ ...EMPTY_KITCHEN, pantry: command.batches }); break;
      case "RemovePantryBatch": shape(["snapshot"]); pantry(command.snapshot); break;
      case "RemoveDinners": {
        shape(["dinners"]); const days = new Set();
        for (const value of list(command.dinners, 2_000)) {
          const dinner = object(value); fields(dinner, ["date", "expectedMealId"]); date(dinner.date); id(dinner.expectedMealId);
          if (days.has(dinner.date)) invalid("Duplicate dinner date."); days.add(dinner.date);
        }
        break;
      }
      case "RestoreRemoved": shape(["pantry", "meals"]); list(command.pantry, 500, false); validateKitchenState({ ...EMPTY_KITCHEN, pantry: command.pantry }); meals(list(command.meals, 2_000, false)); break;
      case "SetFavorite": shape(["recipeId", "favorite"]); id(command.recipeId); bool(command.favorite); break;
      case "SetCookingProfile": shape(["profile"]); validateCookingProfile(command.profile); break;
      case "SetPersonalRecipeAmounts":
        shape(["recipeId"], ["amounts"]); id(command.recipeId);
        if (Object.hasOwn(command, "amounts")) validateKitchenState({ ...EMPTY_KITCHEN, personalRecipeAmounts: { [command.recipeId as string]: command.amounts } }); break;
      case "SetShoppingBought": shape(["key", "bought"]); text(command.key, 500); bool(command.bought); break;
      case "UndoShoppingCheck": shape(["key", "cycleId"]); text(command.key, 500); id(command.cycleId); break;
      case "BeginPurchaseCycle": {
        shape(["previous", "bought"]); bool(command.bought);
        const previous = object(command.previous); fields(previous, ["purchaseId", "key", "pantryId"], ["cycleId"]);
        id(previous.purchaseId); text(previous.key, 500); id(previous.pantryId); if (Object.hasOwn(previous, "cycleId")) id(previous.cycleId); break;
      }
      case "UncheckShoppingWeek": shape(["week"]); date(command.week); break;
      default: invalid("Unknown kitchen command type.");
    }
    if (new TextEncoder().encode(JSON.stringify(command)).byteLength > MAX_KITCHEN_COMMAND_BYTES) invalid("The command exceeds the storage limit.");
    return structuredClone(command) as KitchenCommand;
  } catch (error) {
    if (error instanceof KitchenValidationError) throw new KitchenCommandValidationError(error.message);
    throw error;
  }
}

const previewFields = ["week", "seed", "preferReviewedMains", "expectedRevision"];
function checkReviewScope(entry: Entry) {
  if (typeof entry.expectedRevision !== "number" || !Number.isSafeInteger(entry.expectedRevision) || entry.expectedRevision < 0 || entry.expectedRevision >= Number.MAX_SAFE_INTEGER) invalid("Invalid kitchen revision.");
  if (Object.hasOwn(entry, "timezone")) {
    text(entry.timezone, 100);
    try { new Intl.DateTimeFormat("en", { timeZone: entry.timezone }); }
    catch { invalid("Invalid planning timezone."); }
  }
}

export function checkPlanningScope(entry: Entry) {
  date(entry.week);
  if (new Date(entry.week + "T12:00:00Z").getUTCDay() !== 1 || entry.week > "9999-12-25") invalid("Choose a week starting on Monday.");
  checkReviewScope(entry);
}

const recipeUpdateFields = ["date", "expectedMealId", "expectedRevision"];
function checkRecipeUpdate(entry: Entry) {
  date(entry.date);
  id(entry.expectedMealId);
  checkReviewScope(entry);
}

export function parseRecipeUpdatePreview(value: unknown): RecipeUpdatePreviewRequest {
  const entry = object(value);
  fields(entry, recipeUpdateFields, ["timezone"]);
  checkRecipeUpdate(entry);
  return entry as unknown as RecipeUpdatePreviewRequest;
}

function checkPlanOptions(entry: Entry) {
  checkPlanningScope(entry);
  bool(entry.preferReviewedMains);
  if (typeof entry.seed !== "number" || !Number.isInteger(entry.seed) || entry.seed < 0 || entry.seed > 0xffffffff) invalid("Invalid plan seed.");
}

export function parseFillEmptyDaysPreview(value: unknown): FillEmptyDaysPreviewRequest {
  const entry = object(value);
  fields(entry, previewFields, ["timezone"]);
  checkPlanOptions(entry);
  return entry as unknown as FillEmptyDaysPreviewRequest;
}

function parseReview(value: unknown, required: string[]) {
  const entry = object(value);
  fields(entry, ["commandId", "review"]);
  id(entry.commandId);
  const review = object(entry.review);
  fields(review, [...required, "timezone", "today", "catalogRevision", "digest"]);
  date(review.today);
  if (typeof review.catalogRevision !== "number" || !Number.isSafeInteger(review.catalogRevision) || review.catalogRevision < 0) invalid("Invalid reviewed catalog revision.");
  if (typeof review.digest !== "string" || !/^[a-f0-9]{64}$/.test(review.digest)) invalid("Invalid plan review.");
  return { commandId: entry.commandId as string, review };
}

export function parseFillEmptyDaysApply(value: unknown): FillEmptyDaysApplyRequest {
  const { commandId, review } = parseReview(value, previewFields);
  checkPlanOptions(review);
  return { commandId, review: review as unknown as FillEmptyDaysReview };
}

export function parseRecipeUpdateApply(value: unknown): RecipeUpdateApplyRequest {
  const { commandId, review } = parseReview(value, recipeUpdateFields);
  checkRecipeUpdate(review);
  return { commandId, review: review as unknown as RecipeUpdateReview };
}

/** Stable across JSON object-key order; arrays and every precondition retain identity. */
export async function kitchenCommandHash(command: object): Promise<string> {
  function canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => [key, canonical(value)]));
    return value;
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(canonical(command))));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
