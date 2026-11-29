"use client";

import { ChefAnswerContent } from "./CookingTechniqueReferences";
import { PersonalRecipeAmountsEditor } from "./PersonalRecipeAmountsEditor";
import { compareKitchens } from "../lib/kitchen-recovery";
import { isEverydayRecipe, missingEverydayRecipeCount, recipeIntroduction } from "../lib/everyday-collection";
import { pantryRecipeFit, comparePantryRecipeFit, isBasicSeasoning, type PantryRecipeFit } from "../lib/pantry-recipe-fit";
import { CatalogSetup } from "./CatalogSetup";
import { HouseholdSettings } from "./HouseholdSettings";
import { useAppSession } from "../lib/app-session";
import { householdDate } from "../lib/private-storage";

/* eslint-disable @next/next/no-img-element -- Recipe images come from source adapters with dynamic hostnames. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Recipe, RecipeMetadata, RecipeMetadataMap } from "../lib/recipe-types";
import { evaluateRecipeConstraints, normalizeConstraints } from "../lib/recipe-constraints";
import { availablePantryNames } from "../lib/kitchen-stock";
import { parseKitchenBackup, serializeKitchenBackup } from "../lib/kitchen-backup";
import { ThemeToggle } from "./ThemeToggle";
import { ValidatedInput } from "./ValidatedInput";
import { PantryImportPreview } from "./PantryImportPreview";
import { PantryView } from "./PantryView";
import type { PantryDraftLocations } from "./PantryStorageControls";
import { PantryDinnerResults } from "./PantryDinnerResults";
import { DinnerEstimate } from "./DinnerEstimate";
import { compareDinnerCandidates, evaluateDinnerCandidates, type DinnerCandidate } from "../lib/dinner-candidates";
import { availableTonightIngredients, findPantryDinners, tonightSuggestionPantry, type PantryDinnerMatch } from "../lib/pantry-dinner";
import { normalizePantryLocation, suggestPantryLocation, type PantryLocationFilter } from "../lib/pantry-location";
import { constraintsForRecipeQuery, queryRequestsRecipes } from "../lib/recipe-query";

import { IngredientChips } from "./IngredientChips";
import { Modal } from "./Modal";
import { pantryDraftRows, reconcilePantryDraftLocations, pantryInputProblem, quickPantryAdditions, pantryInputStock, type PantryInputRow } from "../lib/pantry-input";
import { CookingWorkspace } from "./CookingWorkspace";
import { UseSoonSummary, UseSoonResults } from "./UseSoon";
import { pantryDateGroups, rankUseSoonDinners, type PantryFilter } from "../lib/use-soon";
import { ChosenDinner } from "./ChosenDinner";
import { DinnerCompletionReview } from "./DinnerCompletionReview";
import { PurchasePreview } from "./PurchasePreview";
import { purchasePreviewProblem, purchaseUndoProblem, shoppingForWeek, unappliedBoughtItems, type PurchaseDraft } from "../lib/shopping-purchases";
import { ChefGrounding, recipeEvidenceExcerpt } from "./ChefGrounding";
import { chefMealHash, chefMealPreview, chefRecipeHash, cookingMethodStep, cookingSourceStep } from "../lib/chef-context";
import type { ChefDinnerContext, ChefApiResponse } from "../lib/chef-schema";
import { MAX_CHEF_REFINEMENT_LENGTH } from "../lib/chef-schema";
import { COOKING_SESSION_KEY, writeCookingSession, canCompleteCookingSession, cookingHasRunningTimer, createCookingSession, parseCookingSession, plannedDinnerFingerprint, type CookingSession } from "../lib/cooking-session";
import { useKitchen } from "../lib/use-kitchen";
import type { DinnerAmountsPatch } from "../lib/kitchen-commands";
import { DEFAULT_COOKING_PROFILE, DINNER_AMOUNT_LIMITS, mealScale, type CookingProfile, type KitchenState, type PantryLocation, type PantryStock, type PlannedMeal, type PersonalRecipeAmounts } from "../lib/kitchen-types";
import { addDateDays, createPlannedMeal, dinnerSelectionStatus, LEGACY_STORAGE_KEY, PREFERENCES_STORAGE_KEY, weekStart } from "../lib/kitchen-state";
import { FillEmptyDaysDialog, readPendingDinnerSave, PENDING_DINNER_SAVE_KEY, type DinnerReviewRequest, type PendingDinnerSave } from "./FillEmptyDaysDialog";
import { mealAmountLabel, consumptionPreview, resolvedMealIngredients, undoMealProblem, allocateStockForMeals, mealReadiness, canonicalIngredient, normalizePlanningIngredient } from "../lib/quantities";
import { PlanChat } from "./PlanChat";
import { dateLabel, DinnerAmounts, DurablePlanView, DurableShoppingView } from "./WeeklyKitchenViews";
import { browseRecipes, normalizeRecipeSearch, recipeCompleteness, recipePantryDetails as pantryDetails, RECIPE_PAGE_SIZE } from "../lib/recipe-browser";
import { metricMeasure } from "../lib/recipe-presentation";
import { cookingStepText, isCookingMethodHeading } from "../lib/recipe-instructions";
import { groupPantryBatches, type PantrySort } from "../lib/pantry-browser";

type View = "chef" | "recipes" | "pantry" | "plan" | "shop" | "settings";
type ShoppingDinner = { date: string; mealId: string; scope: "dinner" | "week" };

function shoppingMealFor(origin: ShoppingDinner | null | undefined, week: string, meals: KitchenState["meals"]) {
  if (!origin || typeof origin.date !== "string" || (origin.scope !== "week" && origin.scope !== "dinner")) return;
  const meal = meals[origin.date];
  if (meal?.status === "planned" && meal.id === origin.mealId && weekStart(meal.date) === week) return meal;
}

type FlowBase = { date: string | null; origin: "plan" | "recipes" | "pantry" | null };
type ChefFlow = FlowBase & ({ kind: "discovery" | "dinner" } | { kind: "pantry"; ingredients: string[] } | { kind: "discussion"; recipe: Recipe; mealDate: string | null });

function chefFlowContext(flow: ChefFlow): string {
  return JSON.stringify([flow.kind, flow.date, flow.kind === "discussion" ? [flow.recipe, flow.mealDate] : flow.kind === "pantry" ? flow.ingredients : null]);
}

function dinnerEstimateFingerprint(candidate: DinnerCandidate): string {
  return JSON.stringify([candidate.meal, candidate.readiness, candidate.reason, candidate.frozenCoverage]);
}

function isChefQuestion(text: string): boolean {
  return /\?|^(?:how|why|what|when|where|which|can|could|should|would|does|do|is|are|explain|describe|tell)\b/i.test(text);
}

type Profile = CookingProfile;

type AISettings = {
  provider: "ollama" | "openai";
  ollamaModel: string;
  openaiModel: string;
};

type ChefResponse = {
  answerKind?: ChefApiResponse["answerKind"];
  planningFacts?: ChefApiResponse["planningFacts"];
  cookingTechniques?: ChefApiResponse["cookingTechniques"];
  cookingInstruction?: string;
  cookingTip?: string;
  verification?: ChefApiResponse["verification"];
  evidenceRetrieval?: ChefApiResponse["evidenceRetrieval"];
  answerStatus?: ChefApiResponse["answerStatus"];
  resolvedContext?: ChefDinnerContext;
  readinessByRecipeId?: ChefApiResponse["readinessByRecipeId"];
  selectedEvidenceByRecipeId?: ChefApiResponse["selectedEvidenceByRecipeId"];
  requestQuery?: string;
  recipes: Recipe[];
  generation: "ai" | "catalog_fallback";
  answer: string;
  sourceFacts: Array<{ recipeId: string; fact: string; evidenceId?: string }>;
  chefChanges: Array<{
    recipeId: string;
    change: string;
    reason: string;
  }>;
  recommendations: Array<{
    recipeId: string;
    reason: string;
    matchReason?: string;
    pantryMatch: string[];
    missingIngredients: string[];
  }>;
  citations: Array<{
    recipeId: string;
    title: string;
    sourceName: string;
    sourceUrl: string;
  }>;
  warnings: string[];
  retrieval?: ChefApiResponse["retrieval"];
  metadataByRecipeId?: RecipeMetadataMap;
  outcome?: "matches" | "no_match" | "constraints_unsatisfied" | "catalog_empty";
};

const DEFAULT_PROFILE = DEFAULT_COOKING_PROFILE;

const DEFAULT_SETTINGS: AISettings = {
  provider: "ollama",
  ollamaModel: "qwen3.5:9b",
  openaiModel: "gpt-5.6-terra",
};

const LOCAL_RECIPES: Recipe[] = [
  {
    id: "local-lemon-pasta",
    title: "Lemon Garlic Pantry Pasta",
    image: "",
    category: "Weeknight dinner",
    cuisine: "Mediterranean",
    ingredients: [
      { name: "spaghetti", measure: "250 g" },
      { name: "garlic", measure: "4 cloves" },
      { name: "lemon", measure: "1" },
      { name: "olive oil", measure: "3 tbsp" },
      { name: "parmesan", measure: "1/2 cup" },
    ],
    instructions: [
      "Boil the pasta in well-salted water until al dente, reserving a cup of cooking water.",
      "Gently cook the garlic in olive oil, then add lemon zest and a splash of pasta water.",
      "Toss in the pasta, lemon juice, and parmesan until glossy. Season and serve.",
    ],
    source: { name: "Local starter", url: "#source-note" },
    sourceUrl: "#source-note",
    tags: ["quick", "vegetarian", "pantry"],
  },
  {
    id: "local-chickpea-skillet",
    title: "Tomato Chickpea Skillet",
    image: "",
    category: "Weeknight dinner",
    cuisine: "Mediterranean",
    ingredients: [
      { name: "chickpeas", measure: "2 cans" },
      { name: "tomatoes", measure: "400 g" },
      { name: "onion", measure: "1" },
      { name: "garlic", measure: "3 cloves" },
      { name: "paprika", measure: "1 tsp" },
    ],
    instructions: [
      "Soften the onion in olive oil, then stir in garlic and paprika.",
      "Add tomatoes and chickpeas and simmer until thickened.",
      "Taste, season, and finish with herbs or yogurt if you have them.",
    ],
    source: { name: "Local starter", url: "#source-note" },
    sourceUrl: "#source-note",
    tags: ["vegan", "one-pan", "budget"],
  },
  {
    id: "local-rice-bowl",
    title: "Golden Chicken Rice Bowl",
    image: "",
    category: "Weeknight dinner",
    cuisine: "Home cooking",
    ingredients: [
      { name: "chicken", measure: "400 g" },
      { name: "rice", measure: "1 cup" },
      { name: "onion", measure: "1" },
      { name: "garlic", measure: "2 cloves" },
      { name: "carrot", measure: "2" },
    ],
    instructions: [
      "Season and brown the chicken, then set it aside.",
      "Cook onion, garlic, and carrot in the same pan before stirring in the rice.",
      "Add water or stock, return the chicken, cover, and cook until the rice is tender.",
    ],
    source: { name: "Local starter", url: "#source-note" },
    sourceUrl: "#source-note",
    tags: ["one-pot", "family", "budget"],
  },
];

const STORAGE_KEY = PREFERENCES_STORAGE_KEY;

function tidyIngredient(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function sourceLabel(recipe: Recipe) {
  return recipe.source?.name || "Recipe source";
}

type InstructionSection = {
  title: string;
  steps: string[];
};

function defaultInstructionTitle(recipe: Recipe) {
  const title = recipe.title.toLowerCase();
  if (/instant pot|pressure cooker/.test(title)) return "Instant Pot";
  if (/slow cooker|crockpot/.test(title)) return "Slow cooker";
  if (/air fryer/.test(title)) return "Air fryer";
  return "Main method";
}

function instructionHeading(value: string) {
  const cleaned = value
    .trim()
    .replace(/:$/, "")
    .replace(/\s+(?:instructions?|directions?)$/i, "")
    .trim();
  return cleaned || "Alternate method";
}

function instructionSections(recipe: Recipe): InstructionSection[] {
  const sections: InstructionSection[] = [];
  let current: InstructionSection = {
    title: defaultInstructionTitle(recipe),
    steps: [],
  };

  for (const rawStep of recipe.instructions) {
    const step = cookingStepText(rawStep);
    if (
      !step ||
      /^(?:step\s*#?\s*\d+|instructions?|directions?)\s*[:.)-]?$/i.test(
        step,
      )
    ) {
      continue;
    }
    if (isCookingMethodHeading(step)) {
      if (current.steps.length) sections.push(current);
      current = { title: instructionHeading(step), steps: [] };
      continue;
    }
    current.steps.push(step);
  }

  if (current.steps.length) sections.push(current);
  return sections;
}

export default function RagChefApp() {
  const { local: privateStorage, tab: privateTabStorage, storageKey, session, fetch: kitchenFetch } = useAppSession();
  const hosted = session.mode === "hosted";
  const canEditProfile = !hosted || session.household?.role === "owner";
  const [view, setView] = useState<View>("chef");
  const [chefFlow, setChefFlow] = useState<ChefFlow>({ kind: "dinner", date: null, origin: null });
  const chefFlowRef = useRef(chefFlow);
  useEffect(() => { chefFlowRef.current = chefFlow; }, [chefFlow]);
  const [useSoonId, setUseSoonId] = useState<string | null>(null);
  const [pantryFilter, setPantryFilter] = useState<PantryFilter>("all");
  const [pantrySearch, setPantrySearch] = useState("");
  const [pantrySort, setPantrySort] = useState<PantrySort>("current");
  const [pantryFocusId, setPantryFocusId] = useState<string | null>(null);
  const [pantryFocusRequest, setPantryFocusRequest] = useState(0);
  const chefOrigin = chefFlow.origin;
  const selectionDate = chefFlow.date;
  const pinnedRecipe = chefFlow.kind === "discussion" ? chefFlow.recipe : null;
  const chefMealDate = chefFlow.kind === "discussion" ? chefFlow.mealDate : null;
  const scrollPositions = useRef<Partial<Record<View, number>>>({});
  const focusHeadingOnEntry = useRef<"chef" | "shop" | null>(null);
  const pantryResultsHeading = useRef<HTMLHeadingElement>(null);
  const shoppingDinnerHeading = useRef<HTMLHeadingElement>(null);
  const [discoveryQuery, setDiscoveryQuery] = useState("");
  const [today, setToday] = useState(() => householdDate(session.household?.timezone));
  const dinnerDate = selectionDate ?? today;
  useEffect(() => {
    const refreshDate = () => setToday(householdDate(session.household?.timezone));
    const initial = window.setTimeout(refreshDate, 0);
    const id = window.setInterval(refreshDate, 30_000);
    window.addEventListener("focus", refreshDate);
    document.addEventListener("visibilitychange", refreshDate);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(initial);
      window.removeEventListener("focus", refreshDate);
      document.removeEventListener("visibilitychange", refreshDate);
    };
  }, [session.household?.timezone]);
  useEffect(() => {
    const remember = () => { scrollPositions.current[view] = window.scrollY; };
    const previousTop = scrollPositions.current[view] ?? 0;
    const frame = requestAnimationFrame(() => {
      const freshEntry = focusHeadingOnEntry.current === view;
      focusHeadingOnEntry.current = null;
      window.scrollTo({ top: freshEntry ? 0 : previousTop, left: 0, behavior: "instant" });
      if (freshEntry) {
        const heading = view === "shop" ? shoppingDinnerHeading : pantryResultsHeading;
        heading.current?.focus({ preventScroll: true });
      }
      // Start recording only after the new view has its own scroll position.
      remember();
      window.addEventListener("scroll", remember, { passive: true });
    });
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", remember); };
  }, [view]);
  const kitchen = useKitchen(LOCAL_RECIPES);
  const dateGroups = useMemo(() => pantryDateGroups(kitchen.state.pantry, today), [kitchen.state.pantry, today]);
  const activeUseSoonId = dateGroups.soon.some(item => item.id === useSoonId) ? useSoonId : null;
  useEffect(() => {
    if (!kitchen.ready || !useSoonId || activeUseSoonId) return;
    const timer = window.setTimeout(() => setUseSoonId(null), 0);
    return () => window.clearTimeout(timer);
  }, [kitchen.ready, useSoonId, activeUseSoonId]);
  const kitchenRef = useRef(kitchen);
  useEffect(() => { kitchenRef.current = kitchen; }, [kitchen]);
  const [chefPortions, setChefPortions] = useState("");
  const [chefTurns, setChefTurns] = useState<Array<{ query: string; answer: string }>>([]);
  const [chefRefinements, setChefRefinements] = useState<string[]>([]);
  const pantry = useMemo(() => availablePantryNames(kitchen.state.pantry, today), [kitchen.state.pantry, today]);
  const tonightPantry = useMemo(() => availablePantryNames(tonightSuggestionPantry(kitchen.state.pantry, today), today), [kitchen.state.pantry, today]);
  const freezerPantry = useMemo(() => availablePantryNames(kitchen.state.pantry.filter(stock => stock.location === "freezer"), today), [kitchen.state.pantry, today]);
  const [pantryAddDraft, setPantryAddDraft] = useState<{ text: string; locations: PantryDraftLocations }>({ text: "", locations: {} });
  const pantryDraft = pantryAddDraft.text;
  const setPantryDraft = useCallback((text: string) => {
    setPantryAddDraft(current => ({ text, locations: reconcilePantryDraftLocations(current.text, text, current.locations) }));
  }, []);
  const setPantryDraftLocation = useCallback((key: string, location: PantryLocation | undefined) => {
    setPantryAddDraft(current => ({ ...current, locations: { ...current.locations, [key]: location ?? "" } }));
  }, []);
  const [pantryPreview, setPantryPreview] = useState<PantryInputRow[] | null>(null);
  const pantryPreviewClearsDraft = useRef(true);
  const [pantryError, setPantryError] = useState("");
  const [pantryAddedIds, setPantryAddedIds] = useState<string[]>([]);
  const [pantryAddedDetailed, setPantryAddedDetailed] = useState(false);
  const [pantryAddNotice, setPantryAddNotice] = useState("");
  const [selectedIngredients, setSelectedIngredients] = useState<string[]>([]);
  const [focusPantryPicks, setFocusPantryPicks] = useState(false);
  const [pantryManagementOpen, setPantryManagementOpen] = useState(false);
  const [pantryStorageChoice, setPantryStorageChoice] = useState<PantryLocationFilter>("all");
  const pantryStorage = normalizePantryLocation(pantryStorageChoice, kitchen.state.pantry);
  if (pantryStorageChoice !== pantryStorage) setPantryStorageChoice(pantryStorage);
  const [removals, setRemovals] = useState<{ id: string; label: string; pantry: PantryStock[]; meals: PlannedMeal[] }[]>([]);
  const recoveryRef = useRef<HTMLElement>(null);
  const mobileNavRef = useRef<HTMLElement>(null);
  const hasRemovals = removals.length > 0;
  // Fixed controls reserve scroll space; only obscured focus should move the page.
  useEffect(() => {
    let frame = 0;
    const overlayInset = () => {
      const tops = [recoveryRef.current, mobileNavRef.current]
        .filter((element): element is HTMLElement => Boolean(element?.getClientRects().length))
        .map(element => element.getBoundingClientRect().top);
      const inset = tops.length ? Math.max(12, window.innerHeight - Math.min(...tops) + 12) : 12;
      document.documentElement.style.setProperty("--kitchen-overlay-inset", `${inset}px`);
      return inset;
    };
    const revealFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.closest(".main-content") || target.closest("dialog, .removal-recovery")) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (target !== document.activeElement) return;
        const bottom = window.innerHeight - overlayInset();
        const box = target.getBoundingClientRect();
        if (box.height > bottom - 12) return;
        if (box.bottom > bottom) window.scrollBy({ top: box.bottom - bottom, behavior: "instant" });
        else if (box.top < 12) window.scrollBy({ top: box.top - 12, behavior: "instant" });
      });
    };
    const observer = new ResizeObserver(overlayInset);
    for (const element of [recoveryRef.current, mobileNavRef.current]) if (element) observer.observe(element);
    overlayInset();
    window.addEventListener("resize", overlayInset);
    document.addEventListener("focusin", revealFocus);
    return () => {
      cancelAnimationFrame(frame); observer.disconnect();
      window.removeEventListener("resize", overlayInset);
      document.removeEventListener("focusin", revealFocus);
      document.documentElement.style.removeProperty("--kitchen-overlay-inset");
    };
  }, [hasRemovals]);
  const [undoNotice, setUndoNotice] = useState("");

  const [query, setQuery] = useState("");
  const [recipeQuery, setRecipeQuery] = useState("");
  const [recipeLimit, setRecipeLimit] = useState(RECIPE_PAGE_SIZE);
  const [coreDinnersOnly, setCoreDinnersOnly] = useState(false);
  const [recipeCollection, setRecipeCollection] = useState<"all" | "everyday" | "favorites" | "recent">("all");
  const [maxMinutes, setMaxMinutes] = useState("");
  const profile = kitchen.state.cookingProfile ?? DEFAULT_PROFILE;
  const setProfile = (cookingProfile: Profile) => { if (canEditProfile) kitchen.command({ type: "SetCookingProfile", profile: cookingProfile }); };
  const [settings, setSettings] = useState<AISettings>(DEFAULT_SETTINGS);
  const [catalogRecipes, setCatalogRecipes] = useState<Recipe[]>([]);
  const [contentHashesByRecipeId, setContentHashesByRecipeId] = useState<Record<string, string>>({});
  const [metadataByRecipeId, setMetadataByRecipeId] = useState<RecipeMetadataMap>({});
  const [catalogState, setCatalogState] = useState<"loading" | "ready" | "error">("loading");
  const [reviewFill, setReviewFill] = useState<DinnerReviewRequest | null>(null);
  const [pendingFill, setPendingFill] = useState<PendingDinnerSave | null>(null);
  const [fillSaving, setFillSaving] = useState(false);
  const [fillError, setFillError] = useState("");
  const [planningNotice, setPlanningNotice] = useState("");
  const [preferReviewedMains, setPreferReviewedMains] = useState(true);
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const [planningReasons, setPlanningReasons] = useState<Record<string, string>>({});
  const chefContext = JSON.stringify({ profile, pantry: kitchen.state.pantry, meals: kitchen.state.meals, personalRecipeAmounts: kitchen.state.personalRecipeAmounts ?? {}, settings, today });
  const [chefBusyContext, setChefBusyContext] = useState<string | null>(null);
  const askingChef = chefBusyContext === chefContext;
  const [storedChefError, setChefError] = useState<{ contextKey: string; message: string; prompt: string } | null>(null);
  const chefError = storedChefError?.contextKey === chefContext ? storedChefError : null;
  const [storedChefResult, setChefResult] = useState<(ChefResponse & { contextKey: string }) | null>(null);
  const chefResult = storedChefResult?.contextKey === chefContext ? storedChefResult : null;
  const lastChefPrompt = useRef("");
  const chefRequest = useRef<{ id: number; controller: AbortController | null }>({ id: 0, controller: null });
  const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null);
  const [metric, setMetric] = useState(true);
  const [week, setWeek] = useState(() => weekStart(householdDate(session.household?.timezone)));
  const fillLocation = useRef({ view, week });
  useEffect(() => { fillLocation.current = { view, week }; }, [view, week]);
  const [selectionNotice, setSelectionNotice] = useState("");
  const [pendingChoice, setPendingChoice] = useState<{ date: string; recipe: Recipe; expectedId: string; preview?: DinnerCandidate; selectedKeys?: string[] } | null>(null);
  const [reviewDate, setReviewDate] = useState<string | null>(null);
  const [shoppingReviewDate, setShoppingReviewDate] = useState<string | null>(null);
  const [purchaseItems, setPurchaseItems] = useState<ReturnType<typeof shoppingForWeek> | null>(null);
  const [purchaseNotice, setPurchaseNotice] = useState("");
  const [cookingMealDate, setCookingMealDate] = useState<string | null>(null);
  const [completionDate, setCompletionDate] = useState<string | null>(null);
  const [completionMealId, setCompletionMealId] = useState<string | null>(null);
  const [completionFingerprint, setCompletionFingerprint] = useState<string | null>(null);
  const [completionError, setCompletionError] = useState("");
  const [deductStock, setDeductStock] = useState(false);
  const [pendingCompletion, setPendingCompletion] = useState<{ date: string; mealId: string; sessionId?: string; preview: ReturnType<typeof consumptionPreview> } | null>(null);
  const [methodDate, setMethodDate] = useState<string | null>(null);
  const [shoppingDinner, setShoppingDinner] = useState<ShoppingDinner | null>(null);
  const shoppingMeal = shoppingMealFor(shoppingDinner, week, kitchen.state.meals);
  if (view === "shop" && kitchen.ready && shoppingDinner && !shoppingMeal) {
    setShoppingDinner(null);
    setPurchaseItems(null);
    setShoppingReviewDate(null);
  }
  const [hydrated, setHydrated] = useState(false);
  const [cooking, setCooking] = useState(false);
  const [cookingSession, setCookingSession] = useState<CookingSession | null>(null);
  const cookingSnapshot = useRef<string | null>(null);
  const cookingUnsaved = useRef(false);
  const cookingResolution = useRef(false);
  const [cookingResolving, setCookingResolving] = useState(false);
  const [cookingConflict, setCookingConflict] = useState<{ stored: string | null } | null>(null);
  const [renderedCookingSnapshot, setRenderedCookingSnapshot] = useState<string | null>(null);
  const [cookingStorageNotice, setCookingStorageNotice] = useState("");
  const [pendingCookingStart, setPendingCookingStart] = useState<CookingSession | null>(null);
  const [backupExportError, setBackupExportError] = useState("");
  const [connectionStatus, setConnectionStatus] = useState("");
  const [connectionDetails, setConnectionDetails] = useState<string[]>([]);
  const connectionRequest = useRef(0);
  useEffect(() => () => {
    ++chefRequest.current.id;
    chefRequest.current.controller?.abort();
    chefRequest.current.controller = null;
  }, [chefContext]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const saved = privateStorage.getItem(STORAGE_KEY) ?? privateStorage.getItem(LEGACY_STORAGE_KEY);
        if (saved) {
          const state = JSON.parse(saved);
          if (state.settings)
            setSettings({ ...DEFAULT_SETTINGS, ...state.settings });
        }
      } catch {
        // A corrupt local draft should never prevent the app from opening.
      }
      try {
        cookingSnapshot.current = privateStorage.getItem(COOKING_SESSION_KEY);
        setCookingSession(parseCookingSession(cookingSnapshot.current));
        setRenderedCookingSnapshot(cookingSnapshot.current);
      }
      catch { /* Cooking recovery never prevents the kitchen from opening. */ }
      setPendingFill(readPendingDinnerSave(privateTabStorage));
      setHydrated(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, [privateStorage, privateTabStorage]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      // Keep the old profile until its durable migration has actually saved.
      const previous = JSON.parse(privateStorage.getItem(STORAGE_KEY) ?? "{}");
      const legacyProfile = !kitchen.state.cookingProfile || kitchen.saveState !== "saved" ? previous.profile : undefined;
      privateStorage.setItem(STORAGE_KEY, JSON.stringify({ ...(legacyProfile ? { profile: legacyProfile } : {}), settings }));
    } catch { /* Kitchen recovery is managed separately from preferences. */ }
  }, [hydrated, settings, kitchen.state.cookingProfile, kitchen.saveState, privateStorage]);

  const adoptCookingSnapshot = useCallback((text: string | null) => {
    if (cookingUnsaved.current) {
      setCookingConflict({ stored: text });
      setCookingStorageNotice("Another tab saved different cooking progress. Your unsaved progress is kept in this tab; choose which session to keep.");
      return;
    }
    const previous = parseCookingSession(cookingSnapshot.current);
    const next = parseCookingSession(text);
    cookingSnapshot.current = text;
    setRenderedCookingSnapshot(text); setCookingSession(next);
    if (previous?.id !== next?.id) {
      setCooking(false); setCompletionDate(null); setPendingCompletion(null);
    }
    setCookingStorageNotice("Cooking progress changed in another tab. The latest saved session is available here.");
  }, []);

  useEffect(() => {
    const sync = (event?: StorageEvent) => {
      if (event && event.key !== storageKey(COOKING_SESSION_KEY) && event.key !== null) return;
      try {
        const text = privateStorage.getItem(COOKING_SESSION_KEY);
        if (text !== cookingSnapshot.current) adoptCookingSnapshot(text);
      } catch { /* A failed read must not discard the session in this tab. */ }
    };
    window.addEventListener("storage", sync);
    const focus = () => sync();
    window.addEventListener("focus", focus);
    return () => { window.removeEventListener("storage", sync); window.removeEventListener("focus", focus); };
  }, [adoptCookingSnapshot, privateStorage, storageKey]);

  const persistCookingSession = useCallback(async (next: CookingSession | null, expected = renderedCookingSnapshot): Promise<boolean> => {
    const save = () => {
      const result = writeCookingSession(privateStorage, expected, next);
      if (!result.saved) { adoptCookingSnapshot(result.stored); return false; }
      cookingUnsaved.current = false; setCookingConflict(null);
      cookingSnapshot.current = result.stored;
      setRenderedCookingSnapshot(result.stored); setCookingSession(next); setCookingStorageNotice("");
      return true;
    };
    try {
      // Serialize writes from cooperating tabs, then check their exact snapshot.
      return await (navigator.locks ? navigator.locks.request(storageKey(COOKING_SESSION_KEY), save) : save());
    } catch {
      cookingUnsaved.current = true;
      setCookingSession(next);
      setCookingStorageNotice("Cooking progress could not be saved in this browser. Keep this tab open to retain it.");
      return true;
    }
  }, [adoptCookingSnapshot, renderedCookingSnapshot, privateStorage, storageKey]);

  useEffect(() => {
    if (!pendingCompletion) return;
    const meal = kitchen.state.meals[pendingCompletion.date];
    if (meal?.id !== pendingCompletion.mealId || plannedDinnerFingerprint(meal) !== completionFingerprint) {
      const timer = window.setTimeout(() => setPendingCompletion(null), 0);
      return () => window.clearTimeout(timer);
    }
    if (!kitchen.recoverable || meal.status !== "cooked") return;
    const timer = window.setTimeout(() => {
      if (pendingCompletion.sessionId && cookingSession?.id === pendingCompletion.sessionId) {
        persistCookingSession(null); setCooking(false);
      }
      setCompletionDate(null); setPendingCompletion(null); setSelectedRecipe(null);
      setChefFlow(current => ({ kind: "dinner", date: meal.date, origin: current.origin })); setView("chef");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pendingCompletion, kitchen.recoverable, kitchen.state.meals, cookingSession, completionFingerprint, persistCookingSession]);

  const navigationSnapshot = useRef("");
  useEffect(() => {
    if (!hydrated) return;
    const restore = (event: PopStateEvent) => {
      let saved: { view?: View; flow?: ChefFlow; useSoonId?: string | null; pantryFilter?: PantryFilter; pantryFocusId?: string | null; pantryIngredients?: string[]; pantryLocation?: unknown; week?: string; shoppingDinner?: ShoppingDinner | null } | undefined;
      try {
        saved = hosted ? JSON.parse(privateTabStorage.getItem(`navigation:${event.state?.ragChefNavigationRef}`) ?? "null") : event.state?.ragChefNavigation;
      } catch { return; } // A private history entry may no longer belong to this session.
      if (!saved?.view || !["chef", "recipes", "pantry", "plan", "shop", "settings"].includes(saved.view) || !saved.flow || !["dinner", "discovery", "discussion", "pantry"].includes(saved.flow.kind)) return;
      if (saved.flow.kind === "pantry" && (!Array.isArray(saved.flow.ingredients) || saved.flow.ingredients.length > 500 || saved.flow.ingredients.some(key => typeof key !== "string" || key.length > 200))) return;
      if (saved.pantryIngredients !== undefined && (!Array.isArray(saved.pantryIngredients) || saved.pantryIngredients.length > 500 || saved.pantryIngredients.some(key => typeof key !== "string" || key.length > 200))) return;
      const currentDate = householdDate(session.household?.timezone);
      const currentPantry = kitchenRef.current.state.pantry;
      const restoredWeek = typeof saved.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(saved.week) && weekStart(saved.week) === saved.week
        ? saved.week : weekStart(currentDate);
      const restoredDinner = shoppingMealFor(saved.shoppingDinner, restoredWeek, kitchenRef.current.state.meals) ? saved.shoppingDinner : null;
      const restored = { view: saved.view, flow: saved.flow,
        useSoonId: typeof saved.useSoonId === "string" && pantryDateGroups(currentPantry, currentDate).soon.some(item => item.id === saved.useSoonId) ? saved.useSoonId : null,
        pantryFilter: saved.pantryFilter === "soon" || saved.pantryFilter === "past" || saved.pantryFilter === "undated" || saved.pantryFilter === "unknown" || saved.pantryFilter === "empty" ? saved.pantryFilter : "all" as PantryFilter,
        pantryFocusId: typeof saved.pantryFocusId === "string" && currentPantry.some(item => item.id === saved.pantryFocusId) ? saved.pantryFocusId : null,
        ...(saved.view === "pantry" && saved.pantryIngredients ? { pantryIngredients: saved.pantryIngredients } : {}),
        ...(saved.view === "pantry" ? { pantryLocation: normalizePantryLocation(saved.pantryLocation, currentPantry) } : {}),
        ...(saved.view === "shop" || saved.view === "plan" ? { week: restoredWeek } : {}),
        ...(saved.view === "shop" ? { shoppingDinner: restoredDinner } : {}),
      };
      // Normalize stale history in place so Back cannot loop through a removed item.
      navigationSnapshot.current = JSON.stringify(restored);
      if (hosted) {
        try {
          const id = crypto.randomUUID(); privateTabStorage.setItem(`navigation:${id}`, JSON.stringify(restored));
          window.history.replaceState({ ...window.history.state, ragChefNavigation: undefined, ragChefNavigationRef: id }, "");
        } catch { /* Keep the active view usable when browser storage is unavailable. */ }
      } else window.history.replaceState({ ...window.history.state, ragChefNavigation: restored }, "");
      ++chefRequest.current.id; chefRequest.current.controller?.abort(); setChefBusyContext(null);
      if (chefFlowContext(chefFlowRef.current) !== chefFlowContext(restored.flow)) {
        setChefResult(null); setChefError(null); setChefTurns([]); setQuery("");
        setDiscoveryQuery(""); setChefRefinements([]); setChefPortions(""); lastChefPrompt.current = "";
      }
      setSelectedRecipe(null); setPendingChoice(null); setShoppingReviewDate(null); setMethodDate(null);
      focusHeadingOnEntry.current = null;
      setPantryPreview(null); setPurchaseItems(null); setPurchaseNotice(""); setReviewFill(null);
      if (restored.week) setWeek(restored.week);
      setShoppingDinner(restored.shoppingDinner ?? null);
      setToday(currentDate); setView(restored.view); setChefFlow(restored.flow); setFocusPantryPicks(false);
      if (restored.pantryIngredients) setSelectedIngredients(restored.pantryIngredients);
      else if (restored.flow.kind === "pantry") setSelectedIngredients(restored.flow.ingredients);
      if (restored.view === "pantry") setPantryStorageChoice(restored.pantryLocation ?? "all");
      setUseSoonId(restored.useSoonId); setPantryFilter(restored.pantryFilter); setPantryFocusId(restored.pantryFocusId);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [hydrated, hosted, privateTabStorage, session.household?.timezone]);
  useEffect(() => {
    if (!hydrated) return;
    const snapshot = { view, flow: chefFlow, useSoonId: activeUseSoonId, pantryFilter, pantryFocusId,
      ...(view === "pantry" ? { pantryIngredients: selectedIngredients, pantryLocation: pantryStorage } : {}),
      ...(view === "shop" || view === "plan" ? { week } : {}),
      ...(view === "shop" ? { shoppingDinner } : {}) };
    const serialized = JSON.stringify(snapshot);
    if (serialized === navigationSnapshot.current) return;
    const previous = navigationSnapshot.current ? JSON.parse(navigationSnapshot.current) : null;
    // Picks and location choices update this Pantry entry; completed searches keep their own entries.
    const editingPantry = view === "pantry" && previous?.view === "pantry"
      && JSON.stringify({ ...previous, pantryIngredients: undefined, pantryLocation: undefined }) === JSON.stringify({ ...snapshot, pantryIngredients: undefined, pantryLocation: undefined });
    const staleShoppingEntry = view === "shop" && previous?.view === "shop" && previous.shoppingDinner && !shoppingDinner
      && !shoppingMealFor(previous.shoppingDinner, week, kitchenRef.current.state.meals);
    const changingPlanWeek = view === "plan" && previous?.view === "plan" && previous.week !== week;
    const replace = !navigationSnapshot.current || Boolean(useSoonId && !activeUseSoonId) || editingPantry || staleShoppingEntry || changingPlanWeek;
    navigationSnapshot.current = serialized;
    if (hosted) {
      try {
        const id = crypto.randomUUID(); privateTabStorage.setItem(`navigation:${id}`, serialized);
        window.history[replace ? "replaceState" : "pushState"]({ ...window.history.state, ragChefNavigation: undefined, ragChefNavigationRef: id }, "");
      } catch { /* Do not place private kitchen data in unscoped browser history. */ }
    } else window.history[replace ? "replaceState" : "pushState"]({ ...window.history.state, ragChefNavigation: snapshot }, "");
  }, [view, chefFlow, hydrated, activeUseSoonId, useSoonId, pantryFilter, pantryFocusId, selectedIngredients, pantryStorage, hosted, privateTabStorage, week, shoppingDinner]);

  const loadPlanningCatalog = useCallback(async () => {
    setCatalogState("loading");
    try {
      const response = await kitchenFetch("/api/recipes/catalog", { cache: "no-store" });
      if (!response.ok) throw new Error("Catalog unavailable");
      const data = await response.json() as { recipes: Recipe[]; metadataByRecipeId?: RecipeMetadataMap; contentHashesByRecipeId?: Record<string, string> };
      if (!Array.isArray(data.recipes)) throw new Error("Invalid catalog");
      setCatalogRecipes(data.recipes);
      setContentHashesByRecipeId(data.contentHashesByRecipeId ?? {});
      setMetadataByRecipeId(data.metadataByRecipeId ?? {});
      setCatalogState("ready");
    } catch {
      setCatalogState("error");
    }
  }, [kitchenFetch]);

  useEffect(() => {
    if (!hydrated || !kitchen.ready) return;
    const id = window.setTimeout(() => void loadPlanningCatalog(), 0);
    return () => window.clearTimeout(id);
  }, [hydrated, kitchen.ready, loadPlanningCatalog]);

  const constraints = useMemo(() => normalizeConstraints(profile), [profile]);
  const refinedConstraints = useMemo(() => chefRefinements.reduce((current, refinement) => constraintsForRecipeQuery(refinement, current), constraints), [chefRefinements, constraints]);
  const contentHashForRecipe = (recipe: Recipe) => {
    const current = catalogRecipes.find(item => item.id === recipe.id);
    return current && JSON.stringify(current) === JSON.stringify(recipe) ? contentHashesByRecipeId[recipe.id] : undefined;
  };
  const metadataForRecipe = (recipe: Recipe) => {
    const current = catalogRecipes.find((item) => item.id === recipe.id);
    return current && JSON.stringify(current) === JSON.stringify(recipe) ? metadataByRecipeId[recipe.id] : undefined;
  };
  const eligibilityFor = (recipe: Recipe) => evaluateRecipeConstraints(recipe, metadataForRecipe(recipe), constraints);
  const rankedRecipes = useMemo(() => {
    if (view !== "chef" || chefFlow.kind === "pantry") return [];
    const candidates = catalogRecipes.map(recipe => ({ recipe,
      eligibility: evaluateRecipeConstraints(recipe, metadataByRecipeId[recipe.id], constraints),
      fit: pantryRecipeFit(recipe, tonightPantry),
      role: metadataByRecipeId[recipe.id]?.dinnerRole ?? (isEverydayRecipe(recipe) ? "main" : "unknown"),
    })).filter(item => item.eligibility.eligible);
    const priority = (role: string) => role === "main" ? 0 : role === "unknown" ? 1 : 2;
    return candidates.sort((a, b) => priority(a.role) - priority(b.role)
      || a.eligibility.dislikedIngredients.length - b.eligibility.dislikedIngredients.length
      || comparePantryRecipeFit(a.fit, b.fit)
      || a.recipe.title.localeCompare(b.recipe.title, "en", { sensitivity: "base" })
      || a.recipe.id.localeCompare(b.recipe.id)).map(item => item.recipe);
  }, [view, chefFlow.kind, tonightPantry, constraints, metadataByRecipeId, catalogRecipes]);

  const browseCatalog = useMemo(() => catalogRecipes.filter((recipe) => evaluateRecipeConstraints(recipe, metadataByRecipeId[recipe.id], constraints).eligible), [catalogRecipes, constraints, metadataByRecipeId]);
  const recentlyCooked = useMemo(() => {
    const seen = new Set<string>();
    return Object.values(kitchen.state.meals).filter(meal => meal.status === "cooked")
      .sort((a, b) => (b.completion?.at ?? b.date).localeCompare(a.completion?.at ?? a.date) || b.date.localeCompare(a.date))
      .filter(meal => { if (seen.has(meal.recipeId)) return false; seen.add(meal.recipeId); return true; });
  }, [kitchen.state.meals]);
  const recentOrder = useMemo(() => new Map(recentlyCooked.map((meal, index) => [meal.recipeId, index])), [recentlyCooked]);
  const collectionCatalog = useMemo(() => browseCatalog.filter(recipe => recipeCollection === "all" || (recipeCollection === "everyday" ? isEverydayRecipe(recipe) : recipeCollection === "favorites"
    ? kitchen.state.favoriteRecipeIds?.includes(recipe.id) : recentOrder.has(recipe.id))), [browseCatalog, recipeCollection, kitchen.state.favoriteRecipeIds, recentOrder]);
  const everydayCandidates = useMemo(() => view === "recipes" && recipeCollection === "everyday"
    ? evaluateDinnerCandidates({ recipes: collectionCatalog, kitchen: kitchen.state, today, date: dinnerDate,
      portions: chefPortions ? Number(chefPortions) : null, metadata: metadataByRecipeId, constraints, contentHashesByRecipeId }) : [],
  [view, recipeCollection, collectionCatalog, kitchen.state, today, dinnerDate, chefPortions, metadataByRecipeId, constraints, contentHashesByRecipeId]);
  const everydayCandidatesById = useMemo(() => new Map(everydayCandidates.map(candidate => [candidate.recipe.id, candidate])), [everydayCandidates]);
  const browserSearchMatches = useMemo(() => {
    const matches = browseRecipes(collectionCatalog, recipeQuery, recipeCollection === "everyday" ? tonightPantry : pantry);
    if (recipeCollection !== "everyday") return matches;
    const query = normalizeRecipeSearch(recipeQuery);
    return matches.sort((a, b) => Number(Boolean(query) && normalizeRecipeSearch(b.title) === query)
      - Number(Boolean(query) && normalizeRecipeSearch(a.title) === query)
      || (everydayCandidatesById.has(a.id) && everydayCandidatesById.has(b.id)
        ? compareDinnerCandidates(everydayCandidatesById.get(a.id)!, everydayCandidatesById.get(b.id)!) : 0)
      || a.title.localeCompare(b.title, "en", { sensitivity: "base" })
      || a.id.localeCompare(b.id));
  }, [collectionCatalog, recipeCollection, recipeQuery, pantry, tonightPantry, everydayCandidatesById]);
  const browserMatches = useMemo(() => browserSearchMatches
    .filter(recipe => !coreDinnersOnly || metadataByRecipeId[recipe.id]?.coreDinner), [browserSearchMatches, coreDinnersOnly, metadataByRecipeId]);
  const verifiedTimeRecipes = useMemo(() => browserMatches.filter(recipe => {
    const metadata = metadataByRecipeId[recipe.id];
    return metadata?.totalMinutes != null && metadata.provenance.totalMinutes?.basis === "source";
  }), [browserMatches, metadataByRecipeId]);
  const timeLimit = Number(maxMinutes) > 0 ? Number(maxMinutes) : null;
  const reviewedDinnerCount = browserSearchMatches.filter(recipe => {
    const metadata = metadataByRecipeId[recipe.id];
    return metadata?.coreDinner && (timeLimit === null || (metadata.totalMinutes != null
      && metadata.provenance.totalMinutes?.basis === "source" && metadata.totalMinutes <= timeLimit));
  }).length;
  const browserResults = [...(timeLimit === null ? browserMatches : verifiedTimeRecipes.filter(recipe => metadataByRecipeId[recipe.id].totalMinutes! <= timeLimit))];
  if (recipeCollection === "recent") browserResults.sort((a, b) => recentOrder.get(a.id)! - recentOrder.get(b.id)!);
  const timeHidesMatches = timeLimit !== null && browserMatches.length > 0 && browserResults.length === 0;
  const browserEmptyTitle = timeHidesMatches
    ? verifiedTimeRecipes.length ? "Verified total times exceed your limit." : "Total cooking times are unknown."
    : recipeCollection === "favorites" ? "No favorites match." : recipeCollection === "recent" ? "No previously cooked dinners match." : "No recipes match.";
  const browserEmptyMessage = timeHidesMatches
    ? verifiedTimeRecipes.length
      ? "The recipes with verified times take longer than your limit. Recipes with unknown times are also hidden. Raise or clear the time limit to see more choices."
      : "None of these matching recipes has a source-backed total cooking time. Clear the time limit to browse them; their duration still needs checking."
    : recipeCollection === "favorites" && !kitchen.state.favoriteRecipeIds?.length ? "Save a favorite from a recipe card or its details to find it here."
    : recipeCollection === "recent" && !recentlyCooked.length ? "Dinners you mark cooked will appear here, most recent first."
    : browseCatalog.length === 0 ? "Your saved exclusions hide the available recipes." : "Try fewer words or a different ingredient.";

  const weekDates = useMemo(() => Array.from({ length: 7 }, (_, index) => addDateDays(week, index)), [week]);
  const weekMeals = useMemo(() => weekDates.flatMap((date) => kitchen.state.meals[date] ? [kitchen.state.meals[date]] : []), [kitchen.state.meals, weekDates]);
  const shoppingItems = useMemo(() => shoppingForWeek(kitchen.state, week, today), [kitchen.state, week, today]);
  const shoppingCount = shoppingItems.filter(item => !kitchen.state.shoppingChecked[item.key]).length;
  const shoppingBadge = { value: shoppingCount, text: `${shoppingCount} ${shoppingCount === 1 ? "item" : "items"} to buy` };
  const pantryBadge = { value: pantry.length, text: `${pantry.length} ${pantry.length === 1 ? "ingredient" : "ingredients"}` };
  const visibleShoppingItems = shoppingMeal && shoppingDinner?.scope === "dinner"
    ? shoppingItems.filter(item => item.mealDates.includes(shoppingMeal.date)) : shoppingItems;
  const boughtForReview = view === "shop" ? unappliedBoughtItems(kitchen.state, visibleShoppingItems) : [];
  function recipeAllowed(recipe: Recipe) {
    if (view === "chef" && chefFlow.kind === "pantry") return findPantryDinners([recipe], chefFlow.ingredients, kitchen.state.pantry, today, metadataByRecipeId, constraints, { date: dinnerDate }).matches.length > 0;
    return evaluateRecipeConstraints(recipe, metadataForRecipe(recipe), view === "chef" && !pinnedRecipe ? refinedConstraints : constraints).eligible;
  }

  function addPantryItem(value = pantryDraft, explicitRows?: PantryInputRow[], preserveDraft = false): boolean {
    const rows = explicitRows ?? pantryDraftRows(value).map(({ row, key }) => {
      const location = Object.hasOwn(pantryAddDraft.locations, key) ? pantryAddDraft.locations[key] || undefined : suggestPantryLocation(row.name);
      return location ? { ...row, location } : row;
    });
    setPantryError(""); setPantryAddNotice("");
    if (!kitchen.ready || kitchen.conflict) { setPantryError("Wait for the kitchen to load or resolve its saved changes before adding stock."); return false; }
    if (!rows.length) { setPantryError("Enter at least one ingredient."); return false; }
    pantryPreviewClearsDraft.current = !preserveDraft;
    if (!explicitRows && rows.some(row => row.location)) { setPantryPreview(rows); return true; }
    const quick = quickPantryAdditions(rows, kitchen.state.pantry, today);
    if (quick === null) { setPantryPreview(rows); return true; }
    const inputError = pantryInputProblem(rows, []);
    if (inputError) { setPantryError(inputError); return false; }
    if (!quick.length) { setPantryAddNotice("Already in your pantry in this location. Open ingredient details to change an amount or add more."); if (!preserveDraft) setPantryDraft(""); return true; }
    const error = pantryInputProblem(quick, kitchen.state.pantry);
    if (error) { setPantryError(error); return false; }
    const additions = quick.map(row => pantryInputStock(row, crypto.randomUUID()));
    if (!kitchen.command({ type: "AddPantryBatches", batches: additions })) {
      setPantryError("Ingredients were not added. Your draft is kept. Resolve pending kitchen changes and try again.");
      return false;
    }
    setPantryAddedIds(additions.map(item => item.id)); setPantryAddedDetailed(false); if (!preserveDraft) setPantryDraft("");
    setPantryAddNotice(`Added ${additions.length === 1 ? additions[0].name : `${additions.length} ingredients`}.${quick.length < rows.length ? " Ingredients already on your list were kept as they are." : ""}`);
    setPantryFilter("all"); setPantrySearch(""); setPantryFocusId(null);
    return true;
  }

  function toggleTonightIngredient(key: string) {
    const available = new Set(availableTonightIngredients(kitchen.state.pantry, today).map(item => item.key));
    setSelectedIngredients(current => current.includes(key) ? current.filter(item => item !== key) : available.has(key) ? [...current, key] : current);
  }

  function removeDinnerPick(key: string) {
    if (chefFlow.kind !== "pantry") return;
    const ingredients = chefFlow.ingredients.filter(item => item !== key);
    setSelectedIngredients(ingredients);
    setChefFlow({ ...chefFlow, ingredients });
    if (!ingredients.length) { setFocusPantryPicks(true); setView("pantry"); }
  }

  function findTonightDinners() {
    const available = availableTonightIngredients(kitchen.state.pantry, today);
    if (!available.some(item => selectedIngredients.includes(item.key) && !isBasicSeasoning(item.key))) return;
    setFocusPantryPicks(false);
    newDinnerSearch();
    focusHeadingOnEntry.current = "chef";
    setChefFlow({ kind: "pantry", date: null, origin: "pantry", ingredients: [...selectedIngredients] });
    setSelectionNotice(""); setView("chef");
  }

  function removePantryItem(id: string) {
    const item = kitchen.state.pantry.find((stock) => stock.id === id);
    if (!item) return;
    if (!kitchen.command({ type: "RemovePantryBatch", snapshot: item })) {
      setUndoNotice("This removal was not applied. Resolve pending kitchen changes and try again.");
      return;
    }
    setUndoNotice("");
    setRemovals((items) => [...items, { id: crypto.randomUUID(), label: `Removed ${item.name}.`, pantry: [item], meals: [] }]);
  }

  function removeMeals(dates: string[]) {
    const removed = dates.map((date) => kitchen.state.meals[date]).filter((meal) => meal && !meal.locked && meal.status !== "cooked");
    if (!removed.length) return;
    if (!kitchen.command({ type: "RemoveDinners", dinners: removed.map(meal => ({ date: meal.date, expectedMealId: meal.id })) })) {
      setUndoNotice("This removal was not applied. Resolve pending kitchen changes and try again.");
      return;
    }
    setUndoNotice("");
    setRemovals((items) => [...items, { id: crypto.randomUUID(), label: removed.length === 1 ? `Removed ${removed[0].title}.` : `Removed ${removed.length} dinners.`, pantry: [], meals: removed }]);
  }

  function undoRemoval(removal: typeof removals[number]) {
    const blocked = removal.meals.filter((meal) => kitchen.state.meals[meal.date]);
    const restoring = removal.meals.filter((meal) => !kitchen.state.meals[meal.date]);
    const pantryRows = removal.pantry.filter((item) => !kitchen.state.pantry.some((stock) => stock.id === item.id));
    if (kitchen.state.pantry.length + pantryRows.length > 500) { setUndoNotice("Make room in your pantry before restoring these ingredients."); return; }
    if ((pantryRows.length || restoring.length) && !kitchen.command({ type: "RestoreRemoved", pantry: pantryRows, meals: restoring })) {
      setUndoNotice("Undo was not applied. Resolve pending kitchen changes and try again.");
      return;
    }
    setRemovals((items) => blocked.length ? items.map((item) => item.id === removal.id ? { ...item, pantry: [], meals: blocked } : item) : items.filter((item) => item.id !== removal.id));
    setUndoNotice(blocked.length ? "A dinner now occupies a removed dinner’s date. It was kept; free that date to undo the remaining removal." : "Removal undone.");
  }

  async function askChef(prompt = query, override?: ChefDinnerContext, refinementValues = chefRefinements) {
    chefRequest.current.controller?.abort();
    const controller = new AbortController();
    const requestId = ++chefRequest.current.id;
    chefRequest.current.controller = controller;
    const contextKey = chefContext;
    const finalQuery = prompt.trim() || "What can I cook with what I have?";
    lastChefPrompt.current = finalQuery;
    setChefBusyContext(contextKey);
    setChefError(null);
    try {
      const deadline = Date.now() + 6000;
      while (["saving", "pending", "loading"].includes(kitchenRef.current.saveState) && Date.now() < deadline && !controller.signal.aborted) await new Promise((resolve) => setTimeout(resolve, 100));
      if (controller.signal.aborted) return;
      if (kitchenRef.current.saveState !== "saved") throw new Error("Finish saving your kitchen before asking Chef. Resolve any save conflict, then retry.");
      const uniquePrevious = !pinnedRecipe && chefResult?.recommendations.length === 1 && /\b(it|that one|this recipe)\b/i.test(finalQuery)
        ? chefResult.recipes.find((recipe) => recipe.id === chefResult.recommendations[0].recipeId) : null;
      const target = override?.recipeId ? catalogRecipes.find((recipe) => recipe.id === override.recipeId) ?? cookingSession?.recipe : pinnedRecipe ?? uniquePrevious;
      const mealDate = override ? override.mealDate : chefMealDate;
      const saved = mealDate ? kitchenRef.current.state.meals[mealDate] : undefined;
      const context: ChefDinnerContext = { kitchenRevision: kitchenRef.current.getRevision(), today,
        ...(target ? { recipeId: target.id, recipeHash: await chefRecipeHash(target) } : {}),
        ...(saved ? { mealDate: saved.date, mealId: saved.id, mealHash: await chefMealHash(saved) } : {}),
        ...(override ?? { purpose: "planning", targetDate: selectionDate ?? saved?.date ?? today,
          ...(chefPortions ? { servings: Number(chefPortions) } : {}),
          ...(chefResult ? { previousRecipeIds: chefResult.recipes.filter(recipe => chefResult.recommendations.some(item => item.recipeId === recipe.id)).slice(0, 3).map(recipe => recipe.id) } : {}),
        }) };
      const continuingDiscussion = !override || target?.id === pinnedRecipe?.id && (mealDate ?? null) === chefMealDate;
      const history = continuingDiscussion ? chefTurns.flatMap((turn) => [{ role: "user" as const, content: turn.query }, { role: "assistant" as const, content: turn.answer }]).slice(-6) : [];
      const response = await kitchenFetch("/api/chef", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          query: finalQuery,
          pantry: kitchen.state.pantry.filter((item) => availablePantryNames([item], today).length > 0).map((item) => ({ name: item.name, quantity: item.measure || undefined })),
          profile,
          context, history, refinements: context.recipeId || override?.purpose === "cooking" ? [] : refinementValues,
          provider: settings.provider,
          model:
            settings.provider === "ollama"
              ? settings.ollamaModel
              : settings.openaiModel,
        }),
      });
      const data = await response.json() as ChefResponse & { error?: { code?: string; message?: string } };
      if (requestId !== chefRequest.current.id || controller.signal.aborted) return;
      if (response.status === 409 && data.error?.code === "kitchen_changed") {
        const current = await kitchenRef.current.refreshSavedKitchen(controller.signal);
        if (!current) throw new Error("Review the kitchen save status above, then retry Chef. Your draft is preserved.");
        const state = current.state;
        const refreshedContext = JSON.stringify({ profile: state?.cookingProfile ?? DEFAULT_PROFILE, pantry: state?.pantry ?? [], meals: state?.meals ?? {}, personalRecipeAmounts: state?.personalRecipeAmounts ?? {}, settings, today });
        setChefResult(null);
        setChefError({ contextKey: refreshedContext, prompt: finalQuery, message: "Your kitchen was refreshed from another tab. Retry Chef to use the latest saved amounts and cooking preferences." });
        return;
      }
      if (!response.ok) throw new Error(data.error?.message || "Chef could not load the approved catalog. Please retry.");
      setChefResult({ ...data, contextKey, requestQuery: finalQuery });
      if (!pinnedRecipe && data.resolvedContext?.recipeId) {
        const recipe = data.recipes.find(item => item.id === data.resolvedContext!.recipeId);
        if (recipe) setChefFlow(current => ({ ...current, kind: "discussion", recipe, mealDate: data.resolvedContext?.mealDate ?? null }));
      }
      if (data.answerStatus !== "unverified") setChefTurns((turns) => [...(continuingDiscussion ? turns : []), { query: finalQuery, answer: data.answer }].slice(-3));
      if (data.metadataByRecipeId) setMetadataByRecipeId((current) => ({ ...current, ...data.metadataByRecipeId }));
    } catch (error) {
      if (requestId !== chefRequest.current.id || controller.signal.aborted) return;
      setChefResult(null);
      setChefError({ contextKey, prompt: finalQuery, message: error instanceof Error ? error.message : "Chef could not load suggestions. Please retry." });
    } finally {
      if (requestId === chefRequest.current.id) setChefBusyContext(null);
    }
  }

  function submitChefQuestion(prompt: string) {
    const text = prompt.trim() || (!pinnedRecipe && !chefResult && !chefRefinements.length ? discoveryQuery || "What can I cook with what I have?" : "");
    if (!text) return;
    const question = isChefQuestion(text) || queryRequestsRecipes(text);
    const refining = !pinnedRecipe && discoveryQuery && (chefResult || chefRefinements.length) && !question;
    if (refining && text.length > MAX_CHEF_REFINEMENT_LENGTH) return;
    if (refining && chefRefinements.length >= 6 && !chefRefinements.includes(text)) return;
    setQuery("");
    if (refining) {
      const values = [...new Set([...chefRefinements, text])];
      setChefRefinements(values); setChefResult(null);
      void askChef(discoveryQuery, undefined, values);
    } else {
      if (!pinnedRecipe) setDiscoveryQuery(text);
      void askChef(text);
    }
  }

  function changeChefRefinements(values: string[]) {
    cancelChef(); setChefRefinements(values); setChefResult(null);
    if (discoveryQuery) void askChef(discoveryQuery, undefined, values);
  }

  function cancelChef() {
    ++chefRequest.current.id;
    chefRequest.current.controller?.abort();
    chefRequest.current.controller = null;
    setChefBusyContext(null);
  }

  async function submitReviewedDinners(attempt: PendingDinnerSave) {
    setPendingFill(attempt);
    setFillSaving(true);
    setFillError("");
    // Persist the exact approved request before sending. A tab reload may occur
    // after the kitchen commits but before this browser receives the receipt.
    let recoverableAfterReload = true;
    try { privateTabStorage.setItem(PENDING_DINNER_SAVE_KEY, JSON.stringify(attempt)); }
    catch { recoverableAfterReload = false; }
    try {
      const result = await kitchen.applyEmptyDays(attempt.request.review, attempt.request.commandId);
      setPendingFill(null);
      try { privateTabStorage.removeItem(PENDING_DINNER_SAVE_KEY); } catch { /* A retained receipt is safe to replay. */ }
      if (result.current) {
        const current = result.current.state?.meals;
        const matching = attempt.dinners.filter(meal => current?.[meal.date]?.id === meal.id);
        setPlanningReasons(result.current.revision === result.receiptRevision ? Object.fromEntries(matching.map(meal => [meal.id, meal.reason])) : {});
        if (fillLocation.current.view === "plan" && fillLocation.current.week === attempt.request.review.week) setFocusDate(matching[0]?.date ?? null);
        setPlanningNotice(matching.length === attempt.dinners.length
          ? `Saved ${matching.length} ${matching.length === 1 ? "dinner" : "dinners"} to the week plan.`
          : "Dinner save confirmed. The week also includes later edits.");
      } else setPlanningNotice(result.stale);
      return result;
    } catch (error) {
      setFillError(recoverableAfterReload ? "The dinner save is unconfirmed. Reconnect and retry to check the receipt."
        : "The dinner save is unconfirmed. Keep this tab open and retry when connected.");
      // Update an older local view even if the cook closes the dialog before retrying.
      void kitchen.refreshSavedKitchen();
      throw error;
    } finally { setFillSaving(false); }
  }

  function patchDinner(date: string, expectedId: string, patch: DinnerAmountsPatch) {
    kitchen.command({ type: "ChangeDinnerAmounts", date, expectedMealId: expectedId, patch });
  }

  function beginCompletion(meal: PlannedMeal) {
    setCompletionError("");
    setCompletionDate(meal.date); setCompletionMealId(meal.id); setCompletionFingerprint(plannedDinnerFingerprint(meal)); setDeductStock(false);
  }

  function confirmCompletion() {
    if (!completionDate || pendingCompletion) return;
    const meal = kitchen.state.meals[completionDate];
    if (!meal || meal.id !== completionMealId || meal.status === "cooked" || plannedDinnerFingerprint(meal) !== completionFingerprint) return;
    const preview = consumptionPreview(meal, kitchen.state.pantry, today);
    if (!kitchen.command({ type: "CompleteDinner", date: meal.date, expectedMealId: meal.id, expectedFingerprint: completionFingerprint!, deductStock, occurredAt: new Date().toISOString(), today })) {
      setCompletionError("Dinner was not completed. Your choices are kept. Resolve pending kitchen changes and try again.");
      return;
    }
    setCompletionError("");
    setPendingCompletion({ date: meal.date, mealId: meal.id, preview, ...(cooking && cookingSession ? { sessionId: cookingSession.id } : {}) });
  }

  function focusChefRecipe(recipe: Recipe, mealDate?: string) {
    cancelChef(); setChefError(null); setChefRefinements([]);
    if (pinnedRecipe?.id !== recipe.id || chefMealDate !== (mealDate ?? null)) { setChefTurns([]); setChefResult(null); setQuery(""); }
    if (mealDate) setChefPortions(kitchen.state.meals[mealDate]?.servings ? String(kitchen.state.meals[mealDate].servings) : "");
    setChefFlow({ kind: "discussion", recipe, mealDate: mealDate ?? null, date: mealDate ?? selectionDate, origin: view === "plan" || view === "recipes" ? view : chefOrigin });
    setSelectedRecipe(null); setView("chef");
  }

  function newDinnerSearch() {
    setUseSoonId(null);
    cancelChef(); setDiscoveryQuery(""); setChefTurns([]); setChefResult(null); setChefError(null); setQuery(""); setChefRefinements([]); setChefPortions(""); setMethodDate(null);
    setChefFlow(current => ({ kind: "discovery", date: current.date, origin: current.origin }));
  }

  function showDinner(date = selectionDate ?? today) {
    setUseSoonId(null);
    cancelChef(); setChefResult(null); setChefError(null); setQuery(""); setMethodDate(null);
    setChefFlow(current => ({ kind: "dinner", date, origin: current.origin })); setView("chef");
  }

  function selectUseSoon(id: string) {
    newDinnerSearch(); setUseSoonId(id); setView("chef");
  }

  function reviewPantry(filter: PantryFilter, id?: string) {
    setPantrySearch("");
    setPantryStorageChoice("all");
    if (id) setPantryFocusRequest(request => request + 1);
    setPantryFilter(filter); setPantryFocusId(id ?? null); navigate("pantry");
  }

  function toggleFavorite(recipeId: string) {
    kitchen.command({ type: "SetFavorite", recipeId, favorite: !kitchen.state.favoriteRecipeIds?.includes(recipeId) });
  }

  function addRecipeToPlan(recipe: Recipe) {
    setSelectionNotice("");
    const chosenDate = selectionDate ?? today;
    const current = kitchen.state.meals[chosenDate];
    if (current?.locked || current?.status === "cooked") {
      setSelectionNotice("This dinner is locked or cooked. Choose another day or unlock it in Plan."); return;
    }
    const candidate = dinnerCandidateFor(recipe);
    if ((view === "chef" && chefFlow.kind === "pantry" || view === "recipes" && recipeCollection === "everyday") && !candidate) {
      setSelectionNotice("This dinner or its ingredients changed. Review the refreshed choices and choose again."); return;
    }
    if (current) { setSelectedRecipe(null); setPendingChoice({ date: chosenDate, recipe, expectedId: current.id,
      ...(candidate ? { preview: candidate } : {}),
      ...(view === "chef" && chefFlow.kind === "pantry" ? { selectedKeys: [...chefFlow.ingredients] } : {}),
    }); }
    else chooseMeal(chosenDate, recipe, candidate?.meal, null);
  }

  function chooseMeal(date: string, recipe: Recipe, template?: PlannedMeal, expectedId: string | null = null): boolean {
    if (dinnerSelectionStatus(kitchen.state.meals, date, expectedId) !== "available" || !recipeAllowed(recipe)) {
      setSelectionNotice("This dinner or your exclusions changed. Choose again; the saved dinner is unchanged."); return false;
    }
    const portions = Number(chefPortions);
    const validPortions = Number.isInteger(portions) && portions > 0 && portions <= 100;
    const current = chefMealDate === date && pinnedRecipe?.id === recipe.id && kitchen.state.meals[date]?.recipeId === recipe.id ? kitchen.state.meals[date] : undefined;
    const contentHash = contentHashForRecipe(recipe);
    const fresh = createPlannedMeal(date, recipe, true, { amounts: kitchen.state.personalRecipeAmounts?.[recipe.id], contentHash });
    const chosenTemplate = template ?? (current || validPortions ? chefMealPreview(current ?? fresh, { purpose: "planning", targetDate: date, ...(validPortions ? { servings: portions } : {}) }) : undefined);
    const meal = chosenTemplate ? { ...structuredClone(chosenTemplate), id: fresh.id, date } : fresh;
    if (!kitchen.command({ type: "PlaceDinner", meal, expectedMealId: expectedId })) {
      setSelectionNotice("Dinner was not saved. Your choices are kept. Resolve pending kitchen changes and try again.");
      return false;
    }
    setUseSoonId(null); setPendingChoice(null); setSelectedRecipe(null); setReviewDate(null); setSelectionNotice("");
    setChefPortions(""); setChefResult(null); setChefError(null); setMethodDate(null);
    setWeek(weekStart(date)); setPlanningNotice(`Dinner saved for ${dateLabel(date)}.`);
    if (template && view === "plan") { setFocusDate(date); setPlanningNotice(`Dinner saved for ${dateLabel(date)}.`); }
    else { setChefFlow({ kind: "dinner", date, origin: view === "recipes" || view === "plan" ? view : chefOrigin }); setView("chef"); }
    return true;
  }

  function chooseDay(date: string) {
    if (kitchen.state.meals[date]?.locked || kitchen.state.meals[date]?.status === "cooked") return;
    newDinnerSearch(); setChefFlow({ kind: "discovery", date, origin: "plan" });
    setSelectionNotice(""); setReviewDate(null); setView("chef");
  }

  function navigate(next: View) {
    setReviewFill(null);
    if (next === "chef" && (view === "plan" || view === "recipes")) setChefFlow(current => ({ ...current, origin: view }));
    setSelectionNotice(""); setPendingChoice(null); setReviewDate(null); setFocusPantryPicks(false); setView(next);
  }

  function reviewMeal(date: string) { setShoppingReviewDate(date); }

  function openShopping(meal?: PlannedMeal) {
    focusHeadingOnEntry.current = meal?.status === "planned" ? "shop" : null;
    if (meal) setWeek(weekStart(meal.date));
    setShoppingDinner(meal?.status === "planned" ? { date: meal.date, mealId: meal.id, scope: "dinner" } : null);
    setPurchaseNotice("");
    navigate("shop");
  }

  function confirmPurchases(drafts: PurchaseDraft[]): boolean {
    if (shoppingDinner?.scope === "dinner" && drafts.some(draft => !visibleShoppingItems.some(item => item.key === draft.key))) return false;
    const error = purchasePreviewProblem(kitchen.state, week, today, drafts);
    if (error) { setPurchaseNotice(error); return false; }
    if (!kitchen.command({ type: "RecordPurchase", week, today, drafts, occurredAt: new Date().toISOString() })) return false;
    setPurchaseItems(null); setPurchaseNotice("Purchased items added to pantry.");
    return true;
  }

  function backFromChef() {
    if (chefOrigin === "pantry") navigate("pantry");
    else if (chefOrigin === "plan") {
      const date = selectionDate;
      navigate("plan");
      if (date) setFocusDate(date);
    } else navigate("recipes");
  }

  function cookMeal(date: string) {
    const meal = kitchen.state.meals[date];
    if (!meal?.recipe || meal.status === "cooked") return;
    setCookingMealDate(date);
    const methods = instructionSections(meal.recipe);
    if (methods.length > 1) { showDinner(date); setMethodDate(date); return; }
    startCooking(meal.recipe, methods[0]?.steps ?? meal.recipe.instructions, methods[0]?.title ?? "Source directions", meal);
  }

  function exportBackup() {
    try {
      const blob = new Blob([serializeKitchenBackup(kitchen.state)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = url; link.download = "rag-chef-kitchen-backup.json"; link.click(); URL.revokeObjectURL(url);
      setBackupExportError("");
    } catch (error) { setBackupExportError(error instanceof Error ? error.message : "The backup could not be exported."); }
  }

  function openRecipe(recipe: Recipe) {
    setSelectionNotice("");
    setCookingMealDate(null);
    setSelectedRecipe(recipe);
  }

  function undoCooked(date: string) {
    const problem = undoMealProblem(kitchen.state, date);
    setUndoNotice(problem);
    const meal = kitchen.state.meals[date];
    if (!problem && meal && !kitchen.command({ type: "UndoDinner", date, expectedMealId: meal.id, expectedCompletionId: meal.completion?.id ?? null })) {
      setUndoNotice("Undo was not applied. Resolve pending kitchen changes and try again.");
    }
  }

  async function startCooking(
    recipe: Recipe,
    steps: string[],
    method: string,
    plannedDinner?: PlannedMeal,
  ) {
    if (!steps.length) return;
    const meal = plannedDinner ?? (cookingMealDate ? kitchen.state.meals[cookingMealDate] : undefined);
    const next = createCookingSession(recipe, steps, method, meal?.recipeId === recipe.id ? meal : undefined);
    try {
      const text = privateStorage.getItem(COOKING_SESSION_KEY);
      const current = parseCookingSession(text);
      if (current) {
        if (text !== cookingSnapshot.current) adoptCookingSnapshot(text);
        setPendingCookingStart(next); return;
      }
    } catch { /* Retain the in-tab replacement prompt when storage is unavailable. */ }
    if (cookingSession) { setPendingCookingStart(next); return; }
    if (!await persistCookingSession(next)) { setPendingCookingStart(next); return; }
    setSelectedRecipe(null);
    setCooking(true);
  }

  function changeProviderSettings(next: AISettings) {
    if (next.provider === settings.provider && next.ollamaModel === settings.ollamaModel && next.openaiModel === settings.openaiModel) return;
    ++connectionRequest.current;
    setConnectionStatus("");
    setConnectionDetails([]);
    setSettings(next);
  }

  async function testConnection() {
    const requestId = ++connectionRequest.current;
    setConnectionStatus("Checking…");
    setConnectionDetails([]);
    const model =
      settings.provider === "ollama"
        ? settings.ollamaModel
        : settings.openaiModel;
    try {
      const response = await kitchenFetch(
        `/api/health?provider=${settings.provider}&model=${encodeURIComponent(model)}`,
      );
      const data = await response.json() as { message?: string; capabilities?: Record<string, { ready: boolean; message: string }>; error?: string | { message?: string }; ok?: boolean };
      if (requestId !== connectionRequest.current) return;
      setConnectionStatus(
        data.message ??
          (typeof data.error === "string" ? data.error : data.error?.message) ??
          (data.ok ? "Connected" : "Not configured"),
      );
      setConnectionDetails(["generation", "embeddings", "verification"].flatMap(key => data.capabilities?.[key] ? [data.capabilities[key].message] : []));
    } catch {
      if (requestId === connectionRequest.current) setConnectionStatus("Could not reach the provider");
    }
  }

  const recommendationIds = new Set(
    chefResult?.recommendations.map((item) => item.recipeId) ?? [],
  );
  const failedRequestConstraints = chefError ? constraintsForRecipeQuery(chefError.prompt, refinedConstraints) : refinedConstraints;
  const visibleRecipes = view !== "chef" || chefFlow.kind === "pantry" ? [] : pinnedRecipe
    ? [pinnedRecipe].filter(recipeAllowed)
    : chefResult
    ? chefResult.recipes.filter((recipe) => recommendationIds.has(recipe.id) && recipeAllowed(recipe))
    : catalogState === "ready" ? rankedRecipes.filter((recipe) => evaluateRecipeConstraints(recipe, metadataForRecipe(recipe), failedRequestConstraints).eligible) : [];
  const weekPurchases = (kitchen.state.shoppingPurchases ?? []).filter((purchase) => purchase.week === week);
  const chosenDinner = kitchen.state.meals[dinnerDate];
  const showChosenDinner = view === "chef" && chefFlow.kind === "dinner" && Boolean(chosenDinner);
  const pantryDinnerKeys = chefFlow.kind === "pantry" ? chefFlow.ingredients : selectedIngredients;
  const pantryDinners = useMemo(() => view === "chef" && chefFlow.kind === "pantry"
    ? findPantryDinners(catalogRecipes, pantryDinnerKeys, kitchen.state.pantry, today, metadataByRecipeId, constraints, {
      date: dinnerDate, portions: chefPortions ? Number(chefPortions) : null, meals: kitchen.state.meals,
      personalRecipeAmounts: kitchen.state.personalRecipeAmounts, contentHashesByRecipeId,
    }) : { picks: [], matches: [] },
    [view, chefFlow.kind, catalogRecipes, pantryDinnerKeys, kitchen.state.pantry, kitchen.state.meals, kitchen.state.personalRecipeAmounts, today, dinnerDate, chefPortions, metadataByRecipeId, constraints, contentHashesByRecipeId]);
  const stockDate = dinnerDate > today ? dinnerDate : today;
  const selectedTonightPantry = useMemo(() => availablePantryNames(tonightSuggestionPantry(kitchen.state.pantry, stockDate, pantryDinnerKeys), stockDate),
    [kitchen.state.pantry, stockDate, pantryDinnerKeys]);
  const dinnerFreezerPantry = useMemo(() => availablePantryNames(kitchen.state.pantry.filter(stock => stock.location === "freezer"), stockDate), [kitchen.state.pantry, stockDate]);
  const everydayPantry = useMemo(() => availablePantryNames(tonightSuggestionPantry(kitchen.state.pantry, stockDate), stockDate), [kitchen.state.pantry, stockDate]);
  function dinnerCandidateFor(recipe: Recipe): DinnerCandidate | undefined {
    const candidate = view === "chef" && chefFlow.kind === "pantry"
      ? pantryDinners.matches.find(match => match.recipe.id === recipe.id)
      : view === "recipes" && recipeCollection === "everyday" ? everydayCandidatesById.get(recipe.id) : undefined;
    return candidate && JSON.stringify(candidate.recipe) === JSON.stringify(recipe) ? candidate : undefined;
  }
  const pendingCandidate = useMemo(() => {
    if (!pendingChoice?.preview) return undefined;
    const recipe = catalogRecipes.find(recipe => recipe.id === pendingChoice.recipe.id);
    return recipe ? evaluateDinnerCandidates({ recipes: [recipe], kitchen: kitchen.state, today, date: pendingChoice.date,
      portions: chefPortions ? Number(chefPortions) : null, metadata: metadataByRecipeId, constraints, contentHashesByRecipeId,
      selectedKeys: pendingChoice.selectedKeys,
    })[0] : undefined;
  }, [pendingChoice, catalogRecipes, kitchen.state, today, chefPortions, metadataByRecipeId, constraints, contentHashesByRecipeId]);
  const pendingPreviewChanged = pendingChoice?.preview && pendingCandidate
    && dinnerEstimateFingerprint(pendingChoice.preview) !== dinnerEstimateFingerprint(pendingCandidate);
  const reserved = Object.values(kitchen.state.meals).filter(meal => meal.id !== chosenDinner?.id && weekStart(meal.date) === weekStart(dinnerDate));
  const chosenReadiness = chosenDinner?.recipe && chosenDinner.status !== "cooked" ? mealReadiness(chosenDinner, allocateStockForMeals(reserved, kitchen.state.pantry, today).pantry, today) : null;
  const useSoonResult = useMemo(() => activeUseSoonId && view === "chef" && chefFlow.kind === "discovery"
    ? rankUseSoonDinners({ kitchen: kitchen.state, selectedId: activeUseSoonId, today, date: dinnerDate,
      portions: chefPortions ? Number(chefPortions) : null, recipes: catalogRecipes, metadata: metadataByRecipeId, constraints, contentHashesByRecipeId }) : null,
    [activeUseSoonId, view, chefFlow.kind, kitchen.state, today, dinnerDate, chefPortions, catalogRecipes, metadataByRecipeId, constraints, contentHashesByRecipeId]);
  const addDinnerLabel = dinnerDate === today ? "Choose for tonight" : `Choose for ${dateLabel(dinnerDate, { weekday: "long" })}`;
  const pantryResultsTitle = dinnerDate === today ? "Dinner ideas for tonight" : `Dinner ideas for ${dateLabel(dinnerDate, { weekday: "long" })}`;
  const showingPantryResults = view === "chef" && chefFlow.kind === "pantry";
  const dinnerContext = <details className="dinner-context panel" key={pinnedRecipe?.id ?? "search"} open={selectionDate && !showChosenDinner ? true : undefined}>
    <summary>Dinner day and portions <span>{hydrated ? dateLabel(dinnerDate) : "Choose a dinner day"}{showChosenDinner && chosenDinner ? chosenDinner.servings ? ` · ${chosenDinner.servings} servings` : ` · ${mealScale(chosenDinner)} recipe batches` : chefPortions ? ` · ${chefPortions} servings` : " · Source quantities"}</span></summary>
    <section aria-label="Dinner context" className="dinner-context-fields">
      <label>Dinner day<input type="date" aria-label="Dinner day" value={dinnerDate} onChange={event => { if (event.target.value) {
        cancelChef();
        setChefFlow(current => current.kind === "pantry" ? { ...current, date: event.target.value }
          : { kind: activeUseSoonId ? "discovery" : "dinner", date: event.target.value, origin: current.origin });
        setChefResult(null);
        if (chefFlow.kind !== "pantry" && !(view === "recipes" && recipeCollection === "everyday")) setChefPortions("");
        setMethodDate(null);
      } }} /></label>
      <label>{showChosenDinner && !chosenDinner?.baseServings ? "Recipe batches" : "Cook for"}<ValidatedInput key={showChosenDinner && chosenDinner ? `${chosenDinner.id}:${Boolean(chosenDinner.baseServings)}` : `preview:${pinnedRecipe?.id ?? "discovery"}`} type="number" aria-label="Chef portions" {...DINNER_AMOUNT_LIMITS[showChosenDinner && !chosenDinner?.baseServings ? "batches" : "servings"]} allowEmpty={!showChosenDinner} placeholder="Source portions" disabled={showChosenDinner && Boolean(chosenDinner?.locked || chosenDinner?.status === "cooked")} value={showChosenDinner && chosenDinner ? chosenDinner.baseServings ? chosenDinner.servings ?? "" : chosenDinner.batches : chefPortions} onCommit={value => { cancelChef(); if (showChosenDinner && chosenDinner) patchDinner(chosenDinner.date, chosenDinner.id, chosenDinner.baseServings ? { servings: Number(value) } : { batches: Number(value) }); else setChefPortions(value); setChefResult(null); }} /></label>
      {pinnedRecipe && !pinnedRecipe.servings && <p className="quantity-note">Yield unknown · use recipe batches in dinner amounts.</p>}
    </section>
  </details>;
  const chefComposerError = !pinnedRecipe && discoveryQuery && (chefResult || chefRefinements.length) && !isChefQuestion(query.trim()) && !queryRequestsRecipes(query.trim()) && query.trim().length > MAX_CHEF_REFINEMENT_LENGTH
    ? `Keep dinner refinements to ${MAX_CHEF_REFINEMENT_LENGTH} characters. Shorten your draft and try again; your current choices are unchanged.` : "";

  const completionMeal = completionDate && completionDate !== "unplanned" ? kitchen.state.meals[completionDate] : null;
  const completionValid = Boolean(completionMeal && completionMeal.id === completionMealId && completionMeal.status === "planned"
    && plannedDinnerFingerprint(completionMeal) === completionFingerprint
    && (!cooking || cookingSession && canCompleteCookingSession(cookingSession, completionMeal)));
  const completionReview = completionDate === "unplanned" ? <section className="completion-review" aria-label="Complete cooking"><h2>Finished cooking?</h2><p>{cookingSession?.plannedMeal?.status === "cooked" ? "This dinner is already marked cooked. Your saved dinner and pantry stay unchanged." : "This recipe was not attached to a saved dinner. Your plan and pantry stay as entered."}</p><button className="secondary-button" onClick={() => setCompletionDate(null)}>Back to directions</button><button className="primary-button" onClick={async () => { if (await persistCookingSession(null)) { setCompletionDate(null); setCooking(false); } }}>Finish session</button></section>
    : completionDate && (completionMeal || cookingSession?.plannedMeal) ? <DinnerCompletionReview
      meal={completionMeal ?? cookingSession!.plannedMeal!} preview={pendingCompletion?.preview ?? consumptionPreview(completionMeal ?? cookingSession!.plannedMeal!, kitchen.state.pantry, today)} valid={completionValid}
      deduct={deductStock} setDeduct={setDeductStock} confirm={confirmCompletion} cancel={() => setCompletionDate(null)} pending={Boolean(pendingCompletion)} retry={kitchen.retrySave} error={completionError} /> : null;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button className="brand" onClick={() => navigate("chef")}>
          <span className="brand-mark">R</span>
          <span>
            <strong>RAG Chef</strong>
            <small>Cook with what you have</small>
          </span>
        </button>

        <nav className="side-nav" aria-label="Main navigation">
          <NavButton active={view === "plan"} icon="▦" label="Plan" onClick={() => navigate("plan")} />
          <NavButton active={view === "chef"} icon="✦" label="Chef" onClick={() => navigate("chef")} />
          <NavButton active={view === "recipes"} icon="▤" label="Recipes" onClick={() => navigate("recipes")} />
          <NavButton active={view === "shop"} icon="✓" label="Shopping" onClick={() => openShopping()} count={shoppingBadge} />
          <NavButton active={view === "pantry"} icon="◌" label="Pantry" onClick={() => navigate("pantry")} count={pantryBadge} />
        </nav>

        <div className="source-mini" id="source-note">
          <span className="status-dot" />
          <div>
            <strong>Approved catalog</strong>
            <small>{hosted ? "Shared recipes + catalog fallback" : "Persistent recipes + local fallback"}</small>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <h1 ref={pantryResultsHeading} tabIndex={showingPantryResults ? -1 : undefined}>{showingPantryResults ? pantryResultsTitle : viewTitle(view)}</h1>
          </div>
          <div className="topbar-actions">
            <span className="save-indicator" role="status" title={kitchen.status}>{kitchen.saveState === "saved" ? "Saved" : kitchen.saveState === "loading" ? "Loading…" : kitchen.saveState === "saving" || kitchen.saveState === "pending" ? "Saving…" : kitchen.saveState === "offline" ? "Offline" : kitchen.saveState === "conflict" ? "Save conflict" : "Save failed"}</span>
            <ThemeToggle />
            <button className="secondary-button" aria-label="Settings" aria-current={view === "settings" ? "page" : undefined} onClick={() => setView("settings")}>⚙</button>
          </div>
        </header>

        {removals.length > 0 && <section ref={recoveryRef} className="removal-recovery" aria-label="Recently removed">
          <div className="removal-message"><span role="status">{removals[removals.length - 1].label}</span><div><button className="secondary-button" disabled={!kitchen.ready} onClick={() => undoRemoval(removals[removals.length - 1])}>Undo</button><button className="text-button" aria-label="Dismiss latest removal" onClick={() => setRemovals((items) => items.slice(0, -1))}>Dismiss</button></div></div>
          {removals.length > 1 && <details><summary>Earlier removals ({removals.length - 1})</summary><div className="earlier-removals">{removals.slice(0, -1).map((removal) => <div className="removal-message" key={removal.id}><span>{removal.label}</span><button className="secondary-button" disabled={!kitchen.ready} onClick={() => undoRemoval(removal)}>Undo</button><button className="text-button" aria-label={`Dismiss ${removal.label}`} onClick={() => setRemovals((items) => items.filter((item) => item.id !== removal.id))}>Dismiss</button></div>)}</div></details>}
          {undoNotice && <p role="status">{undoNotice}</p>}
        </section>}

        {(kitchen.saveState === "offline" || kitchen.saveState === "error" || !kitchen.backupAvailable) && <div className="inline-confirm" role="alert"><span>{kitchen.status}{!kitchen.backupAvailable && ` Browser backup is unavailable; keep this tab open until saved to ${hosted ? "the shared kitchen" : "this Mac"}.`}</span><button className="secondary-button" onClick={kitchen.retrySave}>Retry save</button></div>}
        {kitchen.conflict && <div className="inline-confirm" role="alert">
          <span>
            Your browser draft and the saved kitchen differ.{" "}
            {kitchen.combineAvailable ? "You can keep both sets of edits." : hosted ? kitchen.combineReason : "Choose the version to keep."}
            {hosted && " Saving this draft replaces the shared kitchen, including other members’ saved edits."}
            {hosted && !kitchen.combineAvailable && " Export a backup first if you need both versions."}
            {JSON.stringify(kitchen.conflict.state?.cookingProfile ?? DEFAULT_PROFILE) !== JSON.stringify(profile) && " Cooking preferences also differ. Review allergies and equipment before choosing."}
          </span>
          {kitchen.combineAvailable && <button className="primary-button" onClick={kitchen.combineConflict}>Combine safe edits</button>}
          <button className="secondary-button" onClick={() => kitchen.resolveConflict(false)}>Load saved version</button>
          <button className={kitchen.combineAvailable ? "secondary-button" : "primary-button"} onClick={() => kitchen.resolveConflict(true)}>Save this draft</button>
        </div>}
        {pendingFill && !reviewFill && <div className="inline-confirm" role="status">
          <span>{fillSaving ? "Checking dinner save…" : fillError || "A dinner save needs confirmation."} Week of {dateLabel(pendingFill.request.review.week)}.</span>
          <button className="secondary-button" disabled={fillSaving || !kitchen.ready} onClick={() => {
            navigate("plan");
            setWeek(pendingFill.request.review.week);
            void submitReviewedDinners(pendingFill).catch(() => { /* The recovery action remains available. */ });
          }}>Retry dinner save</button>
        </div>}
        {cookingStorageNotice && <p className="quantity-note" role="alert">{cookingStorageNotice}</p>}
        {cookingSession && !cooking && <div className="inline-confirm" role="status"><span>{[cookingSession.timer, ...(cookingSession.extraTimers ?? [])].some(timer => timer.status === "finished") ? "Timer finished. " : "Saved cooking session: "}{cookingSession.recipe.title}</span><button className="primary-button" onClick={() => setCooking(true)}>Resume cooking</button><button className="secondary-button" onClick={() => persistCookingSession(null)}>Discard cooking session</button></div>}
        {kitchen.recoveryCandidates.length > 0 && <details className="panel recovery-panel"><summary>Unsaved kitchens found ({kitchen.recoveryCandidates.length})</summary><p>Review a saved browser draft before replacing the kitchen in this tab. Other tabs keep their work.</p>{kitchen.recoveryCandidates.map((draft) => <article className="recovery-candidate" key={draft.id}><strong>{draft.updatedAt ? new Date(draft.updatedAt).toLocaleString() : "Time unknown"}</strong><p>{draft.pantryCount} pantry rows · {draft.mealCount} dinners</p><p className="quantity-note">Compared with this kitchen: {draft.differences.pantryAdded} pantry rows added, {draft.differences.pantryRemoved} removed, {draft.differences.pantryChanged} changed; {draft.differences.mealsAdded} dinners added, {draft.differences.mealsRemoved} removed, {draft.differences.mealsChanged} changed; {draft.differences.favoritesChanged} favorites changed; {draft.differences.personalAmountsChanged} personal amount sets changed; {draft.differences.shoppingCyclesChanged} purchase cycles changed; {draft.differences.shoppingPurchasesChanged} purchase receipts changed.{draft.differences.cookingProfileChanged && " Cooking preferences differ."}{!draft.differences.cookingProfileChanged ? "" : " Review allergies and equipment after recovery."}</p><div className="modal-actions"><button className="secondary-button" disabled={kitchen.busy} onClick={() => { if (kitchen.recoverDraft(draft.id)) setView("plan"); }}>Recover this draft</button><button className="text-button" disabled={kitchen.busy} onClick={() => kitchen.discardDraft(draft.id)}>Discard this draft</button></div></article>)}</details>}
        <fieldset className="kitchen-workspace" disabled={!kitchen.ready}>

        {(view === "recipes" || view === "chef") && <>
          {chefFlow.kind === "discovery" && chosenDinner && <div className="inline-confirm" role="status"><span>Choosing a replacement for {dateLabel(dinnerDate)}. Your saved dinner stays until you confirm.</span><button className="secondary-button" onClick={() => showDinner()}>Cancel change</button></div>}
          {selectionDate && !chosenDinner && <p className="quantity-note" role="status">Choosing dinner for {dateLabel(selectionDate, { weekday: "long", month: "long", day: "numeric" })}.</p>}
          {chefFlow.kind === "discovery" && selectionDate && !chosenDinner && chefOrigin === "plan" && <button className="secondary-button" onClick={() => { cancelChef(); setChefFlow({ kind: "dinner", date: null, origin: "plan" }); navigate("plan"); }}>Cancel selection</button>}
          {selectionNotice && <p role="alert">{selectionNotice}</p>}
        </>}

        {view === "chef" && (<>
          <div className="discovery-navigation">
            <button className="text-button flow-back" onClick={backFromChef}>{chefOrigin === "pantry" ? "← Back to pantry" : chefOrigin === "plan" ? "← Back to plan" : chefOrigin === "recipes" ? "← Back to Recipes" : "Browse recipes"}</button>
            {chefOrigin === "plan" && <button className="text-button" onClick={() => navigate("recipes")}>Browse recipes</button>}
            {pinnedRecipe && chosenDinner && <button className="secondary-button" onClick={() => showDinner()}>Back to dinner</button>}
            {!showChosenDinner && (pinnedRecipe || discoveryQuery) && <button className="text-button" onClick={newDinnerSearch}>New dinner search</button>}
          </div>
          {!pinnedRecipe && !useSoonResult && chefFlow.kind !== "pantry" && hydrated && kitchen.ready && <UseSoonSummary items={dateGroups.soon} pastCount={dateGroups.past.length} select={selectUseSoon} review={reviewPantry} />}
          {showChosenDinner && chosenDinner ? <>
            {dinnerContext}
            {planningNotice && <p role="status">{planningNotice}</p>}
            <ChosenDinner key={chosenDinner.id} meal={chosenDinner} today={today} readiness={chosenReadiness}
              eligibility={chosenDinner.recipe ? eligibilityFor(chosenDinner.recipe) : undefined}
              patch={patch => patchDinner(chosenDinner.date, chosenDinner.id, patch)} cook={() => cookMeal(chosenDinner.date)} change={newDinnerSearch}
              details={() => { setCookingMealDate(chosenDinner.date); setSelectedRecipe(chosenDinner.recipe ?? null); }}
              shop={() => openShopping(chosenDinner)}
              undo={() => undoCooked(chosenDinner.date)}
              methods={chosenDinner.recipe ? instructionSections(chosenDinner.recipe) : []} methodsOpen={methodDate === chosenDinner.date}
              cancelMethod={() => setMethodDate(null)} selectMethod={index => {
                if (!chosenDinner.recipe) return;
                const method = instructionSections(chosenDinner.recipe)[index];
                if (method) { setMethodDate(null); startCooking(chosenDinner.recipe, method.steps, method.title, chosenDinner); }
              }} />
          </> : chefFlow.kind === "pantry" ? <PantryDinnerResults
            context={dinnerContext} title={pantryResultsTitle}
            picks={pantryDinners.picks} matches={pantryDinners.matches} removePick={removeDinnerPick}
            catalogState={catalogState} change={() => navigate("pantry")} retry={() => void loadPlanningCatalog()}
            browse={() => { setRecipeCollection("all"); setRecipeQuery(""); setCoreDinnersOnly(false); setMaxMinutes(""); setRecipeLimit(RECIPE_PAGE_SIZE); navigate("recipes"); }}
            setup={catalogRecipes.length === 0 ? <CatalogSetup loaded={loadPlanningCatalog} /> : undefined}
            renderCard={candidate => <RecipeCard recipe={candidate.recipe} details={pantryDetails(candidate.recipe, selectedTonightPantry)} pantryFit={pantryRecipeFit(candidate.recipe, selectedTonightPantry, dinnerFreezerPantry)} pantryPicks={candidate} candidate={candidate} featured={false}
              metadata={metadataByRecipeId[candidate.recipe.id]} dietUnknowns={eligibilityFor(candidate.recipe).dietUnknowns}
              open={() => openRecipe(candidate.recipe)} add={() => addRecipeToPlan(candidate.recipe)} addLabel={addDinnerLabel}
              favorite={kitchen.state.favoriteRecipeIds?.includes(candidate.recipe.id)} toggleFavorite={() => toggleFavorite(candidate.recipe.id)} />} /> : useSoonResult ? <>
            {dinnerContext}
            <UseSoonResults key={activeUseSoonId} result={useSoonResult} clear={newDinnerSearch}
              review={() => reviewPantry("soon", activeUseSoonId ?? undefined)}
              browse={() => { setUseSoonId(null); navigate("recipes"); }} catalogState={catalogState} retry={() => void loadPlanningCatalog()}
              renderCard={candidate => <RecipeCard recipe={candidate.recipe} details={pantryDetails(candidate.recipe, pantry)}
                featured={false} readiness={candidate.readiness} metadata={metadataByRecipeId[candidate.recipe.id]}
                dietUnknowns={candidate.eligibility.dietUnknowns} open={() => openRecipe(candidate.recipe)}
                askAboutRecipe={() => focusChefRecipe(candidate.recipe)}
                add={() => addRecipeToPlan(candidate.recipe)} addLabel={addDinnerLabel} />} />
          </> : catalogState === "ready" && catalogRecipes.length === 0 && !pinnedRecipe ? <CatalogSetup loaded={loadPlanningCatalog} /> : <ChefView key={pinnedRecipe?.id ?? "discovery"} dinnerContext={dinnerContext}
            pinnedRecipe={pinnedRecipe}
            turns={chefTurns}
            refinements={pinnedRecipe ? [] : chefRefinements}
            changeRefinements={changeChefRefinements}
            pantry={pantry}
            pantryItems={kitchen.state.pantry.filter((item) => availablePantryNames([item], today).length > 0)}
            pantryDraft={pantryDraft}
            setPantryDraft={setPantryDraft}
            query={query}
            composerError={chefComposerError}
            setQuery={setQuery}
            addPantryItem={addPantryItem}
            pantryError={pantryError}
            reviewPantryItem={(id) => reviewPantry("all", id)}
            askChef={(prompt) => { submitChefQuestion(prompt ?? query); return Promise.resolve(); }}
            askingChef={askingChef}
            refining={Boolean(discoveryQuery && (chefResult || chefRefinements.length))}
            cancelChef={() => { cancelChef(); setQuery(lastChefPrompt.current); }}
            chefResult={chefResult}
            chefError={chefError?.message ?? ""}
            retryChef={() => void askChef(chefError?.prompt ?? chefResult?.requestQuery ?? query)}
            recipes={visibleRecipes}
            catalogState={catalogState}
            catalogEmpty={catalogRecipes.length === 0}
            retryCatalog={() => void loadPlanningCatalog()}
            openRecipe={openRecipe}
            askAboutRecipe={focusChefRecipe}
            addRecipeToPlan={addRecipeToPlan}
            addLabel={addDinnerLabel}
            detailsFor={(recipe) => pantryDetails(recipe, pantry)}
            fitFor={!chefResult && !pinnedRecipe ? recipe => pantryRecipeFit(recipe, tonightPantry, freezerPantry) : undefined}
            eligibilityFor={(recipe) => evaluateRecipeConstraints(recipe, metadataForRecipe(recipe), failedRequestConstraints)}
            metadataForRecipe={metadataForRecipe}
          />}
        </>)}

        {view === "pantry" && (
          <PantryView
            pantry={kitchen.state.pantry} meals={Object.values(kitchen.state.meals)} week={week}
            setWeek={(value) => { setWeek(value); setPlanningNotice(""); setPlanningReasons({}); setReviewDate(null); }}
            reviewMeal={(date) => showDinner(date)}
            error={pantryError} notice={pantryAddNotice} addedIds={pantryAddedIds}
            selectedIngredients={selectedIngredients} toggleIngredient={toggleTonightIngredient} focusPicks={focusPantryPicks}
            findDinners={findTonightDinners} clearSelection={() => setSelectedIngredients([])}
            managementOpen={pantryManagementOpen} setManagementOpen={setPantryManagementOpen}
            storage={pantryStorage} setStorage={setPantryStorageChoice}
            today={today} filter={pantryFilter} setFilter={setPantryFilter} focusId={pantryFocusId} focusRequest={pantryFocusRequest} select={selectUseSoon}
            search={pantrySearch} setSearch={setPantrySearch} sort={pantrySort} setSort={setPantrySort}
            draft={pantryDraft}
            setDraft={setPantryDraft}
            draftLocations={pantryAddDraft.locations}
            setDraftLocation={setPantryDraftLocation}
            add={(rows: PantryInputRow[], preserveDraft?: boolean) => addPantryItem(pantryDraft, rows, preserveDraft)}
            remove={removePantryItem}
            command={kitchen.command}
          />
        )}

        {view === "recipes" && (
          <section className="recipe-section catalog-browser" aria-label="Recipe collection">
            <div className="recipe-collections" role="group" aria-label="Recipe collections">
              {([["all", "All recipes"], ["everyday", "Everyday dinners"], ["favorites", "Favorites"], ["recent", "Cook again"]] as const).map(([value, label]) => <button key={value} className="secondary-button" aria-pressed={recipeCollection === value} onClick={() => { setRecipeCollection(value); setRecipeLimit(RECIPE_PAGE_SIZE); }}>{label}</button>)}
            </div>
            <div className="catalog-search panel">
              <label htmlFor="recipe-search">Search recipes</label>
              <div className="catalog-search-row">
                <input id="recipe-search" type="search" placeholder="Recipe name or ingredient…" value={recipeQuery} onChange={event => { setRecipeQuery(event.target.value); setRecipeLimit(RECIPE_PAGE_SIZE); }} />
                <button className="secondary-button" disabled={!recipeQuery} onClick={() => { setRecipeQuery(""); setRecipeLimit(RECIPE_PAGE_SIZE); }}>Clear search</button>
              </div>
              <div className="catalog-filters">
                <div><label><input type="checkbox" aria-describedby="reviewed-dinners-help" checked={coreDinnersOnly} onChange={event => { setCoreDinnersOnly(event.target.checked); setRecipeLimit(RECIPE_PAGE_SIZE); }} />Reviewed dinners</label>
                  {catalogState === "ready" && <p id="reviewed-dinners-help" className="quantity-note">{reviewedDinnerCount} reviewed {reviewedDinnerCount === 1 ? "dinner matches" : "dinners match"} these filters. Main dishes may still need amount or diet review.</p>}
                </div>
                <div><label>Maximum total minutes<input type="number" min="1" max="1440" placeholder="Any" value={maxMinutes} aria-describedby="verified-times-help" onChange={event => { setMaxMinutes(event.target.value); setRecipeLimit(RECIPE_PAGE_SIZE); }} /></label>
                  {catalogState === "ready" && <p id="verified-times-help" className="quantity-note">{verifiedTimeRecipes.length} of {browserMatches.length} matching recipes have verified total cooking times.</p>}
                  {timeLimit !== null && <><p className="quantity-note">Time filtering includes source-backed total times only. Recipes with unknown times are hidden.</p><button className="text-button" onClick={() => { setMaxMinutes(""); setRecipeLimit(RECIPE_PAGE_SIZE); }}>Clear time limit</button></>}
                </div>
              </div>
            </div>
            {recipeCollection === "everyday" && <p className="quantity-note">Eight familiar dinners with preparation from scratch. Original recipes, not kitchen-tested; total times are unmeasured. Save the ones you enjoy to Favorites.</p>}
            {catalogState === "ready" && catalogRecipes.length > 0 && recipeCollection === "everyday" && missingEverydayRecipeCount(catalogRecipes) > 0 && <CatalogSetup expand loaded={loadPlanningCatalog} />}
            {recipeCollection === "recent" && <p className="quantity-note">Pick a dinner you’ve cooked before. Current recipe quantities and your selected portions apply.</p>}
            {recipeCollection === "favorites" && <p className="quantity-note">Your saved favorites. Saved exclusions still apply; unavailable recipes are hidden.</p>}
            <div className="catalog-plan-controls">{dinnerContext}<button className="text-button" onClick={() => { newDinnerSearch(); setChefFlow(current => ({ ...current, origin: "recipes" })); navigate("chef"); }}>Ask Chef</button></div>
            {catalogState === "loading" ? <div className="empty-state" role="status"><strong>Loading your recipe collection…</strong></div>
              : catalogState === "error" ? <div className="empty-state" role="alert"><strong>The recipe collection could not load.</strong><p>Your saved dinners are unchanged. Retry to browse the approved catalog.</p><button className="primary-button" onClick={() => void loadPlanningCatalog()}>Retry recipes</button></div>
              : <>
                <p className="catalog-count" role="status">{browserResults.length} of {browseCatalog.length} recipes{browserResults.length > recipeLimit ? ` · Showing ${recipeLimit}` : ""}</p>
                {(profile.allergies.length > 0 || constraints.diets.length > 0 || constraints.equipmentSpecified) && <p className="quantity-note">{catalogRecipes.length - browseCatalog.length} recipes hidden by your saved diet, allergy or equipment requirements. Unknown dietary suitability stays visible with a label. Always check source ingredients and labels; recipes are not allergy-certified.</p>}
                {catalogRecipes.length === 0 ? <CatalogSetup loaded={loadPlanningCatalog} />
                  : browserResults.length === 0 ? recipeCollection === "everyday" && missingEverydayRecipeCount(catalogRecipes) === 8 ? null : <div className="empty-state"><strong>{browserEmptyTitle}</strong><p>{browserEmptyMessage}</p></div>
                  : <div className="recipe-grid">{browserResults.slice(0, recipeLimit).map((recipe) => <RecipeCard key={recipe.id} recipe={recipe} metadata={metadataByRecipeId[recipe.id]} details={pantryDetails(recipe, pantry)}
                    pantryFit={recipeCollection === "everyday" ? pantryRecipeFit(recipe, everydayPantry, dinnerFreezerPantry) : pantryRecipeFit(recipe, pantry)}
                    candidate={recipeCollection === "everyday" ? everydayCandidatesById.get(recipe.id) : undefined}
                    dietUnknowns={eligibilityFor(recipe).dietUnknowns} featured={false} open={() => openRecipe(recipe)} add={() => addRecipeToPlan(recipe)} addLabel={recipeCollection === "recent" ? addDinnerLabel.replace("Choose", "Cook again") : addDinnerLabel} favorite={kitchen.state.favoriteRecipeIds?.includes(recipe.id)} toggleFavorite={() => toggleFavorite(recipe.id)} />)}</div>}
                {browserResults.length > recipeLimit && <div className="catalog-more"><button className="secondary-button" onClick={() => setRecipeLimit((limit) => limit + RECIPE_PAGE_SIZE)}>Show more</button></div>}
              </>}
          </section>
        )}

        {view === "plan" && hydrated && kitchen.ready && !weekMeals.length && <section className="onboarding-next" aria-label="Get started"><p>Choose tonight’s dinner to get started. Your shopping list builds itself.</p><button className="text-button" onClick={() => navigate("settings")}>Review preferences</button><button className="text-button" onClick={() => navigate("pantry")}>Add pantry ingredients</button></section>}
        {view === "plan" && reviewFill?.week === week && <FillEmptyDaysDialog {...reviewFill}
          apply={submitReviewedDinners} close={() => setReviewFill(null)} />}
        {view === "plan" && (
          <div className="plan-workspace">
            {hydrated && kitchen.ready && <PlanChat key={storageKey(week)} week={week} revision={kitchen.getRevision()}
              ready={kitchen.saveState === "saved" && !pendingFill} provider={settings.provider}
              model={settings.provider === "ollama" ? settings.ollamaModel : settings.openaiModel} refreshKitchen={kitchen.refreshSavedKitchen}
              openView={destination => {
                if (destination === "plan") setFocusDate(week);
                else if (destination === "shopping") openShopping();
                else navigate(destination);
              }} />}
            <div className="plan-week">
              <DurablePlanView
                focusDate={focusDate}
                clearFocusDate={() => setFocusDate(null)}
                catalogState={catalogState}
                retryCatalog={() => void loadPlanningCatalog()}
                planningNotice={planningNotice}
                planningReasons={planningReasons}
                week={week}
                today={hydrated ? today : undefined}
                setWeek={(value) => { setWeek(value); setPlanningNotice(""); setPlanningReasons({}); setReviewDate(null); }}
                meals={kitchen.state.meals}
                command={kitchen.command}
                removeMeals={removeMeals}
                chooseMeal={chooseMeal}
                chooseDay={chooseDay}
                cookMeal={cookMeal}
                reviewDate={reviewDate}
                setReviewDate={setReviewDate}
                generatePlan={() => setReviewFill({ week, preview: signal => kitchen.previewEmptyDays(week, preferReviewedMains, signal) })}
                fillReady={kitchen.saveState === "saved" && !pendingFill}
                preferReviewedMains={preferReviewedMains}
                setPreferReviewedMains={setPreferReviewedMains}
                openMeal={(date) => { const meal = kitchen.state.meals[date]; if (meal?.recipe) { setCookingMealDate(date); setSelectedRecipe(meal.recipe); } }}
                markCooked={date => beginCompletion(kitchen.state.meals[date])}
                undoCooked={undoCooked}
                goShopping={() => openShopping()}
                shoppingCount={shoppingCount}
              />
            </div>
          </div>
        )}

        {view === "shop" && (<>
          {purchaseNotice && <p role="status">{purchaseNotice}</p>}
          <DurableShoppingView
            items={visibleShoppingItems}
            dinnerHeadingRef={shoppingDinnerHeading}
            dinnerContext={shoppingMeal && shoppingDinner ? {
              date: shoppingMeal.date, title: shoppingMeal.title, scope: shoppingDinner.scope,
              setScope: scope => setShoppingDinner({ ...shoppingDinner, scope }),
              backToDinner: () => showDinner(shoppingMeal.date),
            } : undefined}
            checked={kitchen.state.shoppingChecked}
            cycles={kitchen.state.shoppingCycles} purchases={kitchen.state.shoppingPurchases}
            command={kitchen.command}
            hasPlan={weekMeals.length > 0}
            week={week}
            purchaseAction={boughtForReview.length ? <button className="primary-button" onClick={() => { setPurchaseNotice(""); setPurchaseItems(boughtForReview); }}>Add bought items to pantry</button> : undefined}
            purchaseHistory={weekPurchases.length ? <details className="purchase-history"><summary>Pantry additions ({weekPurchases.length})</summary>
              {weekPurchases.slice().reverse().map((purchase) => {
                const problem = purchaseUndoProblem(kitchen.state, purchase);
                return <div className="purchase-history-row" key={purchase.id}><strong>Added to pantry: {purchase.items.map((item) => `${item.pantry.name} ${item.pantry.measure || "(amount unknown)"}`).join(", ")}</strong><button className="text-button" disabled={Boolean(problem)} onClick={() => kitchen.command({ type: "UndoPurchase", purchaseId: purchase.id })}>Undo pantry additions</button>{problem && <small>{problem}</small>}</div>;
              })}
            </details> : undefined}
            goPlan={() => setView("plan")}
            reviewMeal={reviewMeal}
          />
        </>)}

        {view === "settings" && (
          <SettingsView
            profile={profile}
            setProfile={setProfile}
            settings={settings}
            setSettings={changeProviderSettings}
            connectionStatus={connectionStatus}
            connectionDetails={connectionDetails}
            testConnection={() => void testConnection()}
            exportBackup={exportBackup}
            backupExportError={backupExportError}
            restoreBackup={kitchen.restoreBackup}
            canRestore={kitchen.ready && !kitchen.busy}
            currentKitchen={kitchen.state}
            sources={[...new Map(catalogRecipes.map((recipe) => [recipe.source.name, recipe.source])).values()]}
          />
        )}
        {pantryError && view !== "pantry" && view !== "chef" && <p role="alert">{pantryError}</p>}
        {(view !== "pantry" || pantryAddedDetailed) && pantryAddedIds.some(id => kitchen.state.pantry.some(stock => stock.id === id)) && <div className="inline-confirm" role="status"><span>Added {pantryAddedIds.filter(id => kitchen.state.pantry.some(stock => stock.id === id)).length} pantry {pantryAddedDetailed ? "batches" : "ingredients"}.</span><button className="text-button" onClick={() => {
          if (pantryAddedDetailed) reviewPantry("all", pantryAddedIds.find(id => kitchen.state.pantry.some(stock => stock.id === id)));
          else { setPantryFocusId(null); navigate("pantry"); }
        }}>{pantryAddedDetailed ? "View added batches" : "View pantry"}</button><button className="text-button" onClick={() => setPantryAddedIds([])}>Dismiss</button></div>}

        {undoNotice && !removals.length && <p role="status">{undoNotice}</p>}
        </fieldset>
      </main>

      <nav ref={mobileNavRef} className="mobile-nav" aria-label="Main navigation">
        <NavButton active={view === "plan"} icon="▦" label="Plan" onClick={() => navigate("plan")} />
        <NavButton active={view === "chef"} icon="✦" label="Chef" onClick={() => navigate("chef")} />
        <NavButton active={view === "recipes"} icon="▤" label="Recipes" onClick={() => navigate("recipes")} />
        <NavButton active={view === "shop"} icon="✓" label="Shopping" onClick={() => openShopping()} count={shoppingBadge} />
        <NavButton active={view === "pantry"} icon="◌" label="Pantry" onClick={() => navigate("pantry")} count={pantryBadge} />
      </nav>

      {pantryPreview && <PantryImportPreview rows={pantryPreview} pantry={kitchen.state.pantry} change={rows => { setPantryPreview(rows); setPantryError(""); }} submitError={pantryError} close={() => setPantryPreview(null)} disabled={!kitchen.ready || Boolean(kitchen.conflict)} editExisting={(id) => { setPantryPreview(null); reviewPantry("all", id); }} confirm={() => {
        const error = pantryInputProblem(pantryPreview, kitchen.state.pantry);
        if (error) { setPantryError(error); return; }
        const additions = pantryPreview.map((row) => pantryInputStock(row, crypto.randomUUID()));
        if (!kitchen.command({ type: "AddPantryBatches", batches: additions })) {
          setPantryError("Ingredients were not added. Your draft is kept. Resolve pending kitchen changes and try again.");
          return;
        }
        setPantryAddedIds(additions.map(stock => stock.id)); setPantryAddedDetailed(true);
        setPantryFilter("all"); setPantrySearch(""); setPantryStorageChoice("all"); setPantryFocusId(additions[0]?.id ?? null);
        setPantryPreview(null); if (pantryPreviewClearsDraft.current) setPantryDraft(""); setPantryError("");
      }} />}
      {purchaseItems && <PurchasePreview items={purchaseItems} state={kitchen.state} week={week} today={today} close={() => setPurchaseItems(null)} confirm={confirmPurchases} />}
      {shoppingReviewDate && <Modal className="kitchen-modal-backdrop" label="Review dinner amounts" close={() => setShoppingReviewDate(null)}><section className="panel kitchen-modal">
        {kitchen.state.meals[shoppingReviewDate]?.recipe ? <><h2>{kitchen.state.meals[shoppingReviewDate].title}</h2><p>{dateLabel(shoppingReviewDate)} · Shopping updates as you edit.</p><DinnerAmounts meal={kitchen.state.meals[shoppingReviewDate]} patch={(patch) => {
          const expected = kitchen.state.meals[shoppingReviewDate].id;
          patchDinner(shoppingReviewDate, expected, patch);
        }} /></> : <p>This dinner is no longer available. Review the current plan.</p>}
        <button className="primary-button" onClick={() => setShoppingReviewDate(null)}>Back to shopping</button>
      </section></Modal>}
      {pendingChoice && <Modal className="kitchen-modal-backdrop" label="Replace dinner" close={() => setPendingChoice(null)}><section className="panel kitchen-modal">
        <h2>Replace this dinner?</h2>
        {selectionNotice && <p role="alert" className="field-error">{selectionNotice}</p>}
        <p>Replace {kitchen.state.meals[pendingChoice.date]?.title} on {dateLabel(pendingChoice.date)} with {pendingCandidate?.recipe.title ?? pendingChoice.recipe.title}?</p>
        {pendingPreviewChanged && <p role="status">Your kitchen changed. The dinner estimate below has been refreshed; review it before replacing.</p>}
        {pendingCandidate && <DinnerEstimate {...pendingCandidate} />}
        {pendingChoice.preview && !pendingCandidate && <p role="alert">This choice is no longer available. Keep your current dinner and review the refreshed choices.</p>}
        {dinnerSelectionStatus(kitchen.state.meals, pendingChoice.date, pendingChoice.expectedId) !== "available" && <p>This dinner changed or became locked or cooked. Cancel and choose again.</p>}
        <div className="modal-actions"><button className="secondary-button" onClick={() => setPendingChoice(null)}>Keep current dinner</button>
          <button className="primary-button" disabled={dinnerSelectionStatus(kitchen.state.meals, pendingChoice.date, pendingChoice.expectedId) !== "available" || Boolean(pendingChoice.preview && !pendingCandidate)}
            onClick={() => chooseMeal(pendingChoice.date, pendingCandidate?.recipe ?? pendingChoice.recipe, pendingCandidate?.meal, pendingChoice.expectedId)}>Replace dinner</button>
        </div>
      </section></Modal>}
      {!cooking && completionReview && <Modal className="kitchen-modal-backdrop" label="Complete dinner" close={() => { if (!pendingCompletion) setCompletionDate(null); }}><section className="panel kitchen-modal">{completionReview}</section></Modal>}

      {selectedRecipe && !cooking && (
        <RecipeDrawer
          recipe={selectedRecipe}
          candidate={dinnerCandidateFor(selectedRecipe)}
          personalAmountsEditor={<PersonalRecipeAmountsEditor
            key={JSON.stringify([selectedRecipe.id, contentHashForRecipe(selectedRecipe), kitchen.state.personalRecipeAmounts?.[selectedRecipe.id]])}
            recipe={selectedRecipe} contentHash={contentHashForRecipe(selectedRecipe)}
            saved={kitchen.state.personalRecipeAmounts?.[selectedRecipe.id]} disabled={!kitchen.ready || kitchen.busy}
            save={(amounts: PersonalRecipeAmounts | undefined) => kitchen.command({ type: "SetPersonalRecipeAmounts", recipeId: selectedRecipe.id, amounts })} />}
          favorite={kitchen.state.favoriteRecipeIds?.includes(selectedRecipe.id)}
          toggleFavorite={() => toggleFavorite(selectedRecipe.id)}
          plannedMeal={cookingMealDate ? kitchen.state.meals[cookingMealDate] : undefined}
          pantry={pantry}
          metric={metric}
          setMetric={setMetric}
          chefResult={chefResult}
          eligibility={eligibilityFor(selectedRecipe)}
          metadata={metadataForRecipe(selectedRecipe)}
          close={() => setSelectedRecipe(null)}
          askAboutRecipe={() => focusChefRecipe(selectedRecipe, cookingMealDate ?? undefined)}
          addToPlan={() => addRecipeToPlan(selectedRecipe)}
          addLabel={addDinnerLabel}
          selectionError={selectionNotice}
          start={(steps, method) => void startCooking(selectedRecipe, steps, method)}
        />
      )}

      {cookingSession && (
        <CookingWorkspace
          key={cookingSession.id}
          session={cookingSession}
          visible={cooking}
          chefBusy={askingChef}
          chefUnavailable={kitchen.saveState === "saved" ? "" : kitchen.status}
          chefError={chefError?.message ?? ""}
          chefReply={chefResult?.resolvedContext?.purpose === "cooking" && chefResult.resolvedContext.recipeId === cookingSession.recipe.id
            && chefResult.resolvedContext.mealId === cookingSession.plannedMeal?.id ? chefResult : null}
          askChefStep={(question) => {
            const sourceStep = cookingSourceStep(cookingSession.recipe, cookingSession.instructions, cookingSession.step);
            const methodStep = cookingMethodStep(cookingSession.recipe, cookingSession.instructions, cookingSession.step, sourceStep, question);
            const meal = cookingSession.plannedMeal;
            if (pinnedRecipe?.id !== cookingSession.recipe.id || chefMealDate !== (meal?.date ?? null)) { setChefTurns([]); setChefResult(null); }
            setChefFlow(current => ({ kind: "discussion", recipe: cookingSession.recipe, mealDate: meal?.date ?? null, date: meal?.date ?? today, origin: current.origin }));
            setChefPortions(meal?.servings ? String(meal.servings) : "");
            void Promise.all([chefRecipeHash(cookingSession.recipe), meal ? chefMealHash(meal) : Promise.resolve(undefined)]).then(([recipeHash, mealHash]) => askChef(question, { purpose: "cooking", recipeId: cookingSession.recipe.id, recipeHash, ...(mealHash ? { mealHash } : {}),
              ...(sourceStep ? { stepEvidenceId: sourceStep } : {}), ...(methodStep ? { methodStep } : {}), ...(meal ? { mealDate: meal.date, mealId: meal.id, targetDate: meal.date } : { targetDate: today }) }));
          }}
          onChange={persistCookingSession}
          completionReview={completionReview ?? undefined}
          finish={() => {
            if (cookingSession.plannedMeal?.status === "planned") beginCompletion(cookingSession.plannedMeal);
            else setCompletionDate("unplanned");
          }}
          close={() => {
            if (pendingCompletion) return;
            setCompletionDate(null); setCooking(false); setSelectedRecipe(null);
          }}
        />
      )}
      {cookingConflict && <Modal className="kitchen-modal-backdrop" label="Cooking progress changed" close={() => { if (!cookingResolution.current) setCookingConflict(null); }}><section className="panel kitchen-modal"><h2>Keep your unsaved cooking progress?</h2><p>This tab has progress that could not be saved. Another tab saved a different session. Choose which progress to keep.</p><div className="modal-actions"><button className="secondary-button" disabled={cookingResolving} onClick={() => { if (cookingResolution.current) return; cookingUnsaved.current = false; setCookingConflict(null); adoptCookingSnapshot(cookingConflict.stored); }}>Use saved session</button><button className="primary-button" disabled={cookingResolving} onClick={async () => {
        if (cookingResolution.current) return;
        cookingResolution.current = true; setCookingResolving(true);
        try { await persistCookingSession(cookingSession, cookingConflict.stored); }
        finally { cookingResolution.current = false; setCookingResolving(false); }
      }}>Keep this tab’s progress</button></div></section></Modal>}
      {pendingCookingStart && <Modal className="kitchen-modal-backdrop" label="Replace cooking session" close={() => setPendingCookingStart(null)}><section className="panel kitchen-modal"><h2>Keep your current cooking session?</h2><p>{cookingSession?.recipe.title} has saved progress{cookingSession && cookingHasRunningTimer(cookingSession) ? " and running timers" : ""}. Starting {pendingCookingStart.recipe.title} will replace that progress and all timers.</p><div className="modal-actions"><button className="secondary-button" onClick={() => setPendingCookingStart(null)}>Keep current session</button><button className="primary-button" onClick={async () => { if (await persistCookingSession(pendingCookingStart)) { setPendingCookingStart(null); setSelectedRecipe(null); setCooking(true); } }}>Replace cooking session</button></div></section></Modal>}
    </div>
  );
}

function NavButton({
  active,
  icon,
  label,
  onClick,
  count,
}: {
  active: boolean;
  icon: string;
  label: string;
  onClick: () => void;
  count?: { value: number; text: string };
}) {
  return (
    <button className={`nav-button ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}
      aria-label={count?.value ? `${label}, ${count.text}` : label} onClick={onClick}>
      <span className="nav-icon" aria-hidden="true">{icon}</span>
      <span>{label}</span>
      {count?.value ? <span className="nav-count" aria-hidden="true">{count.value}</span> : null}
    </button>
  );
}

function viewTitle(view: View) {
  return {
    chef: "Ask Chef",
    recipes: "Recipes",
    pantry: "Pantry",
    plan: "Weekly plan",
    shop: "Shopping",
    settings: "Settings",
  }[view];
}

function ChefView({
  dinnerContext, pinnedRecipe, turns, refinements, changeRefinements,
  pantry,
  pantryItems,
  pantryDraft,
  setPantryDraft,
  query,
  composerError,
  setQuery,
  addPantryItem,
  pantryError,
  reviewPantryItem,
  askChef,
  askingChef, refining,
  cancelChef,
  chefResult,
  chefError,
  retryChef,
  recipes,
  catalogState,
  catalogEmpty,
  retryCatalog,
  openRecipe,
  askAboutRecipe,
  addRecipeToPlan,
  addLabel,
  detailsFor,
  fitFor,
  eligibilityFor,
  metadataForRecipe,
}: {
  dinnerContext: React.ReactNode;
  pinnedRecipe: Recipe | null;
  turns: Array<{ query: string; answer: string }>;
  refinements: string[];
  changeRefinements: (values: string[]) => void;
  pantry: string[];
  pantryItems: PantryStock[];
  pantryDraft: string;
  setPantryDraft: (value: string) => void;
  query: string;
  composerError: string;
  setQuery: (value: string) => void;
  addPantryItem: (value?: string) => boolean;
  pantryError: string;
  reviewPantryItem: (id: string) => void;
  askChef: (prompt?: string) => Promise<void>;
  askingChef: boolean;
  refining: boolean;
  cancelChef: () => void;
  chefResult: ChefResponse | null;
  chefError: string;
  retryChef: () => void;
  recipes: Recipe[];
  catalogState: "loading" | "ready" | "error";
  catalogEmpty: boolean;
  retryCatalog: () => void;
  openRecipe: (recipe: Recipe) => void;
  askAboutRecipe: (recipe: Recipe) => void;
  addRecipeToPlan: (recipe: Recipe) => void;
  addLabel: string;
  detailsFor: (recipe: Recipe) => ReturnType<typeof pantryDetails>;
  fitFor?: (recipe: Recipe) => PantryRecipeFit;
  eligibilityFor: (recipe: Recipe) => ReturnType<typeof evaluateRecipeConstraints>;
  metadataForRecipe: (recipe: Recipe) => RecipeMetadata | undefined;
}) {
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const pantryGroups = groupPantryBatches(pantryItems);
  const answerRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!chefResult) return;
    const frame = requestAnimationFrame(() => { answerRef.current?.focus({ preventScroll: true }); answerRef.current?.scrollIntoView({ block: "start", behavior: "instant" }); });
    return () => cancelAnimationFrame(frame);
  }, [chefResult]);
  useEffect(() => { if (pinnedRecipe) inputRef.current?.focus(); }, [pinnedRecipe]);

  return (
    <>
      {dinnerContext}
      <section className={`chef-search ${chefResult || pinnedRecipe ? "has-results" : ""}`} aria-label="Ask Chef">
        {!chefResult && !pinnedRecipe && !refining && <div className="chef-welcome"><h2>What would you like to cook?</h2><p>Tell Chef what you want to make or which ingredients you want to use.</p></div>}
        {pinnedRecipe && <strong className="chef-topic">Questions about {pinnedRecipe.title}</strong>}
        {!pinnedRecipe && refining && <strong className="chef-refinement-title">Refine your dinner ideas</strong>}
        <form className="chef-composer" onSubmit={(event) => { event.preventDefault(); void askChef(query); }}>
          <label htmlFor="chef-query">{pinnedRecipe ? "Follow-up question" : "Dinner request"}</label>
          <textarea ref={inputRef} id="chef-query" value={query} rows={2} maxLength={1000}
            aria-invalid={Boolean(composerError)} aria-describedby={`chef-question-help${composerError ? " chef-composer-error" : ""}`}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && query.trim()) { event.preventDefault(); void askChef(query); } }}
            placeholder={pinnedRecipe ? "e.g. What does step 1 mean?" : refining ? "e.g. Without fish, vegetarian, or within 30 minutes" : "e.g. What can I cook with rice and tomatoes?"} />
          <p className="quantity-note chef-question-help" id="chef-question-help">{pinnedRecipe
            ? "Ask about ingredients, a numbered step, or a substitution. Use New dinner search when you want a different meal."
            : refining ? "Add a requirement to narrow these ideas. For cooking questions, choose Ask about this recipe on a card."
            : "Include what you want to use and any requirements, such as vegetarian or without an oven. Leave this blank to use your saved pantry."}</p>
          <div className="composer-bottom"><span>{pinnedRecipe ? "Answers stay with this recipe" : pantry.length ? `${pantry.length} pantry ingredients · Sources included` : "No pantry items yet — you can still choose dinner."}</span>
            <button className="primary-button" disabled={askingChef || Boolean(composerError) || Boolean((pinnedRecipe || refining) && !query.trim())}>{askingChef ? "Checking recipes…" : pinnedRecipe ? "Ask recipe question" : refining ? "Update dinner ideas" : "Find my dinner"}</button>
            {askingChef && <button className="secondary-button" type="button" onClick={cancelChef}>Cancel request</button>}
          </div>
          {composerError && <p id="chef-composer-error" role="alert">{composerError}</p>}
        </form>
        {refinements.length > 0 && <div className="chip-row chef-refinements" aria-label="Dinner refinements">{refinements.map((filter) => <button className="ingredient-chip" key={filter} onClick={() => changeRefinements(refinements.filter((item) => item !== filter))} aria-label={`Remove refinement ${filter}`}>{filter} ×</button>)}</div>}
        {!pinnedRecipe && refinements.length >= 6 && <p className="quantity-note">Six refinements are active. Remove one or start a new dinner search to change these choices. You can still ask a recipe question.</p>}
      </section>
      {askingChef && <p className="grounding-intro" role="status">Searching recipes and checking their sources…</p>}
      {chefError && <section className="inline-confirm chef-error" role="alert"><div><strong>Chef is unavailable</strong><p>{chefError}</p><p>Your local pantry picks are still available below.</p></div><button className="secondary-button" disabled={askingChef} onClick={retryChef}>Retry Chef</button></section>}
      {chefResult && (
        <section ref={answerRef} tabIndex={-1} className="chef-answer" aria-live="polite" aria-label="Chef answer">
          <div className="chef-stamp">{chefResult.answerKind === "planning_quantities" ? "Dinner amounts" : chefResult.answerKind === "recipe_guidance" ? "Recipe guidance" : chefResult.cookingTip ? "Recipe and AI cooking tip" : chefResult.resolvedContext?.purpose === "cooking" && chefResult.generation === "catalog_fallback" ? "Cooking reference" : chefResult.generation === "ai" ? "AI + sources" : "Catalog results"}</div>
          <div>
            <p className="chef-request">{chefResult.requestQuery}</p>
            <ChefAnswerContent result={chefResult} />
            {chefResult.answerStatus === "unsupported" && <strong className="answer-status">Question not established by this source</strong>}
            {chefResult.answerStatus === "unverified" && <><strong className="answer-status">AI answer withheld · Check original evidence</strong><button className="secondary-button" disabled={askingChef} onClick={retryChef}>Retry answer</button></>}
            {chefResult.answerStatus === "needs_clarification" && <strong className="answer-status">{chefResult.answerKind === "planning_quantities" ? "Clarify the ingredient or review its amount" : "Choose a recipe or clarify your question"}</strong>}
            {chefResult.chefChanges.map((change, index) => <div className="advisory-change" key={index}><strong>Suggested change — original recipe unchanged</strong><p>{change.change}</p><small>{change.reason}</small></div>)}
            {chefResult.warnings.map((warning) => <small key={warning}>{warning}</small>)}
          </div>
        </section>
      )}

      {chefResult && <ChefGrounding result={chefResult} openRecipe={openRecipe} />}
      {!askingChef && (!chefResult || chefResult.recommendations.length > 0 && recipes.length > 0) && <section className="recipe-section">
        <div className="section-heading">
          <div>
            <h3>{chefResult ? "Your chef’s shortlist" : pantry.length ? "Pantry picks" : "Dinner ideas"}</h3>
            {chefResult?.retrieval && <p>{chefResult.retrieval.catalogCount} approved recipes searched · {chefResult.generation === "ai" ? "Chef recommendations" : "catalog suggestions"}</p>}
          </div>
        </div>

        <div className="recipe-grid">
          {recipes.slice(0, 3).map((recipe, index) => (
            <RecipeCard
              key={recipe.id}
              recipe={recipe}
              details={detailsFor(recipe)}
              pantryFit={fitFor?.(recipe)}
              dietUnknowns={eligibilityFor(recipe).dietUnknowns}
              recommendation={chefResult?.recommendations.find((item) => item.recipeId === recipe.id)}
              readiness={chefResult?.readinessByRecipeId?.[recipe.id]}
              evidence={chefResult ? recipeEvidenceExcerpt(chefResult, recipe) : undefined}
              metadata={metadataForRecipe(recipe)}
              featured={index === 0}
              open={() => openRecipe(recipe)}
              askAboutRecipe={() => askAboutRecipe(recipe)}
              add={() => addRecipeToPlan(recipe)}
              addLabel={addLabel}
            />
          ))}
        </div>
        {!chefResult && catalogState === "loading" ? <div className="empty-state" role="status"><strong>Loading your recipe collection…</strong></div>
          : !chefResult && catalogState === "error" ? <div className="empty-state" role="alert"><strong>The recipe collection could not load.</strong><p>Your saved dinners are unchanged.</p><button className="primary-button" onClick={retryCatalog}>Retry recipes</button></div>
          : !chefResult && !recipes.length ? <div className="empty-state"><strong>{catalogEmpty ? "Your recipe collection is empty." : "Your saved exclusions hide the available recipes."}</strong><p>{catalogEmpty ? "Import approved recipes to see dinner ideas." : "Keep your exclusions and review the available recipe collection."}</p></div>
          : !recipes.length && (
          <div className="empty-state">
            <strong>{chefResult?.outcome === "no_match" ? "No relevant recipe found." : "No recipes to show."}</strong>
            <p>{chefResult?.outcome === "constraints_unsatisfied" ? "Keep your exclusions and review the available recipe collection." : "Try a different dish or a broader dinner request."}</p>
          </div>
        )}
      </section>}
      <section className="pantry-strip">
        <div className="section-heading compact">
          <div>
            <span className="eyebrow">On hand</span>
            <h3>Your pantry</h3>
          </div>
          <button
            className="text-button"
            type="button"
            aria-expanded={quickAddOpen}
            aria-controls="chef-pantry-quick-add"
            onClick={() => setQuickAddOpen((open) => !open)}
          >
            {quickAddOpen ? "Close" : "+ Add ingredient"}
          </button>
        </div>
        {quickAddOpen && (
          <form
            className="pantry-quick-add"
            id="chef-pantry-quick-add"
            onSubmit={(event) => {
              event.preventDefault();
              if (!pantryDraft.trim()) return;
              if (addPantryItem()) setQuickAddOpen(false);
            }}
          >
            <textarea
              autoFocus
              rows={2}
              aria-label="Ingredient name"
              aria-invalid={Boolean(pantryError)} aria-describedby={pantryError ? "chef-pantry-error" : undefined}
              value={pantryDraft}
              onChange={(event) => setPantryDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setQuickAddOpen(false);
              }}
              placeholder="e.g. spinach"
            />
            <button className="primary-button" type="submit">Add to pantry</button>
          </form>
        )}
        {pantryError && <p id="chef-pantry-error" role="alert">{pantryError}</p>}
        <div className="chip-row">
          {pantryGroups.slice(0, 8).map((group) => (
            <button className="ingredient-chip" key={group.key} onClick={() => reviewPantryItem(group.batches[0].id)} aria-label={`Review pantry ${group.name}`} title="Review pantry batches">
              <span>{ingredientGlyph(group.name)}</span>{group.name}<small>{group.batches.length} {group.batches.length === 1 ? "batch" : "batches"}</small>
            </button>
          ))}
          {pantryGroups.length > 8 && <span className="more-chip">+{pantryGroups.length - 8} ingredients</span>}
        </div>
      </section>

      {turns.length > 1 && <details className="chef-history"><summary>Earlier questions ({turns.length - 1})</summary>{turns.slice(0, -1).map((turn, index) => <div key={index}><strong>{turn.query}</strong><p>{turn.answer}</p></div>)}</details>}
      <details className="grounding-help"><summary>How source-grounded cooking works</summary><p>Chef retrieves recipes from your approved collection before answering. Open “How Chef found this” to see the search, original evidence, and whether an answer was checked. Proposed changes stay separate from source recipes.</p></details>
    </>
  );
}

export function RecipeCard({
  askAboutRecipe,
  favorite, toggleFavorite,
  readiness, evidence, pantryFit, pantryPicks, candidate,
  recipe,
  details,
  featured,
  open,
  add,
  addLabel = "Add to plan",
  dietUnknowns = [],
  recommendation,
  metadata,
}: {
  askAboutRecipe?: () => void;
  favorite?: boolean; toggleFavorite?: () => void;
  evidence?: string;
  pantryFit?: PantryRecipeFit;
  pantryPicks?: Pick<PantryDinnerMatch, "usesPicks" | "frozenPicks">;
  readiness?: import("../lib/quantities").MealReadiness;
  candidate?: DinnerCandidate;
  recipe: Recipe;
  details: ReturnType<typeof pantryDetails>;
  featured: boolean;
  open: () => void;
  add?: () => void;
  addLabel?: string;
  dietUnknowns?: string[];
  recommendation?: ChefResponse["recommendations"][number];
  metadata?: RecipeMetadata;
}) {
  const completeness = recipeCompleteness(recipe);
  const estimate = candidate?.readiness ?? readiness;
  const pickedKeys = new Set(pantryPicks?.usesPicks.map(pick => pick.key));
  const supportingFood = pantryFit?.matchedFood.filter(name => !pickedKeys.has(canonicalIngredient(normalizePlanningIngredient({ name, measure: "" }).name))) ?? [];
  const title = <button className="recipe-title-button" onClick={open}>{recipe.title}</button>;
  const introduction = recipeIntroduction(recipe);
  const quality = <small className="recipe-quality">{recipe.servings ? `${recipe.servings} source servings` : "Yield unknown · recipe batches"}{completeness.amountReviewCount ? ` · ${completeness.amountReviewCount} amounts to review` : " · Amounts quantified"}{metadata?.totalMinutes !== null && metadata?.totalMinutes !== undefined ? ` · ${metadata.totalMinutes} min${metadata.provenance.totalMinutes?.basis === "source" ? " total" : " estimated"}` : ""}</small>;
  const badges = <>
    {isEverydayRecipe(recipe) && <span className="core-badge">Everyday dinner · original recipe</span>}
    {metadata?.coreDinner && <span className="core-badge">Reviewed dinner</span>}
  </>;
  const dietary = dietUnknowns.length > 0 && <p className="diet-note">Diet not verified: {dietUnknowns.map((diet) => diet.replaceAll("_", " ")).join(", ")}</p>;
  const favoriteButton = toggleFavorite && <button className="text-button favorite-toggle" aria-pressed={Boolean(favorite)} aria-label={`${favorite ? "Remove favorite" : "Favorite"}: ${recipe.title}`} onClick={toggleFavorite}>{favorite ? "★ Saved" : "☆ Save favorite"}</button>;
  const choose = add && <button className="primary-button recipe-add-action" onClick={add} aria-label={`${addLabel}: ${recipe.title}`}>{addLabel}</button>;
  const names = pantryFit && <>
    {pantryPicks ? <>
      {supportingFood.length > 0 && <p><strong>Also have:</strong> {supportingFood.join(", ")}</p>}
      {pantryPicks.frozenPicks.length > 0 && <p><strong>Also saved in freezer:</strong> {pantryPicks.frozenPicks.map(pick => pick.name).join(", ")}. Check preparation if using frozen stock.</p>}
    </> : <p><strong>Have:</strong> {pantryFit.matchedFood.length ? pantryFit.matchedFood.join(", ") : "No food ingredients matched yet."}</p>}
    <p><strong>Missing:</strong> {pantryFit.missingFood.filter(name => !pantryFit.inFreezer.includes(name)).join(", ") || "No other food ingredients missing by name."}</p>
    {pantryFit.inFreezer.length > 0 && <p><strong>In freezer:</strong> {pantryFit.inFreezer.join(", ")}. Select these ingredients in Pantry to include them in suggestions; check any preparation needed.</p>}
    {pantryFit.missingSeasonings.some(name => !pantryFit.inFreezer.includes(name)) && <p><strong>Also check:</strong> {pantryFit.missingSeasonings.filter(name => !pantryFit.inFreezer.includes(name)).join(", ")}</p>}
    <small>{candidate ? "Ingredient names matched" : "Names only · amounts not checked"}</small>
  </>;
  return (
    <article className={`recipe-card ${featured ? "featured" : ""} ${candidate ? "measured-recipe" : ""}`}>
      {recipe.image && !candidate && <button className="recipe-image" onClick={open} aria-label={`Open ${recipe.title}`}><img src={recipe.image} alt="" loading="lazy" /></button>}
      <div className="recipe-card-body">
        {candidate ? <>
          <div className="measured-recipe-heading"><h3>{title}</h3>{favoriteButton}</div>
          {pantryPicks && <p className="recipe-picks"><strong>Uses your picks:</strong> {pantryPicks.usesPicks.map(pick => pick.name).join(", ")}</p>}
          {dietary}
          <DinnerEstimate compact {...candidate} choice={choose}>
            <div className="recipe-pantry-fit">{names}</div>
            {quality}{badges}
            {introduction && <p className="recipe-description">{introduction}</p>}
            {recipe.image && <button className="recipe-image" onClick={open} aria-label={`Open ${recipe.title}`}><img src={recipe.image} alt="" loading="lazy" /></button>}
          </DinnerEstimate>
        </> : <>
          <div className="recipe-meta"><span>{recipe.cuisine || recipe.category}</span>{favoriteButton}</div>
          <h4>{title}</h4>
          {introduction && <p className="recipe-description">{introduction}</p>}
          {badges}
          {pantryFit && <div className="recipe-pantry-fit">{names}</div>}
          {!estimate && !pantryFit && <><p className="pantry-coverage">{details.matched.length} of {details.total} ingredients in pantry</p><small className="coverage-note">Names only · amounts not checked</small></>}
          {dietary}{quality}
          {estimate && <DinnerEstimate readiness={estimate} />}
        </>}
        {evidence && <blockquote className="card-source-excerpt"><small>Recipe excerpt</small>{evidence}</blockquote>}
        {!candidate && choose}
        {recommendation && <div className="recommendation-details">{recommendation.matchReason && <p className="match-reason"><strong>Why this match:</strong> {recommendation.matchReason}</p>}{recommendation.reason !== recommendation.matchReason && <p>{recommendation.reason}</p>}<p className="quantity-note" hidden={Boolean(estimate)}>{recommendation.missingIngredients.length ? `Missing ingredient names: ${recommendation.missingIngredients.join(", ")}` : "All ingredient names match your pantry; check quantities before cooking."}</p></div>}
        <div className="recipe-footer">
          <a href={recipe.sourceUrl} target={recipe.sourceUrl.startsWith("#") ? undefined : "_blank"} rel="noreferrer" onClick={(event) => event.stopPropagation()}>
            Source: {sourceLabel(recipe)}
          </a>
          <button className="text-button" onClick={open} aria-label={`View ${recipe.title}`}>View recipe</button>
          {askAboutRecipe && <button className="text-button recipe-question-action" onClick={askAboutRecipe} aria-label={`Ask about ${recipe.title}`}>Ask about this recipe</button>}
        </div>
      </div>
    </article>
  );
}


function SettingsView({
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
  profile: Profile;
  setProfile: (profile: Profile) => void;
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
          <p>Backup: {restorePreview.state.pantry.length} pantry rows · {Object.keys(restorePreview.state.meals).length} dinners · {restorePreview.state.favoriteRecipeIds?.length ?? 0} favorites · {Object.keys(restorePreview.state.personalRecipeAmounts ?? {}).length} personal amount sets</p>
          <p>Current kitchen: {currentKitchen.pantry.length} pantry rows · {Object.keys(currentKitchen.meals).length} dinners · {currentKitchen.favoriteRecipeIds?.length ?? 0} favorites · {Object.keys(currentKitchen.personalRecipeAmounts ?? {}).length} personal amount sets</p>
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
          <button className={`provider-card ${settings.provider === "ollama" ? "selected" : ""}`} aria-pressed={settings.provider === "ollama"} onClick={() => setSettings({ ...settings, provider: "ollama" })}><span className="provider-symbol" aria-hidden="true">OL</span><strong>Ollama</strong><small>Private · runs on this Mac</small></button>
          <button className={`provider-card ${settings.provider === "openai" ? "selected" : ""}`} aria-pressed={settings.provider === "openai"} onClick={() => setSettings({ ...settings, provider: "openai" })}><span className="provider-symbol cloud" aria-hidden="true">OA</span><strong>OpenAI</strong><small>Cloud · API key required</small></button>
        </div>
        <label className="model-field">Model<input value={settings.provider === "ollama" ? settings.ollamaModel : settings.openaiModel} onChange={(event) => setSettings(settings.provider === "ollama" ? { ...settings, ollamaModel: event.target.value } : { ...settings, openaiModel: event.target.value })} /></label>
        <div className="connection-row"><button className="secondary-button" onClick={testConnection}>Test connection</button><span role="status">{connectionStatus || "Not tested"}</span></div>
        {connectionDetails.length > 0 && <ul aria-label="Chef capabilities">{connectionDetails.map((detail, index) => <li key={index}>{detail}</li>)}</ul>}
      </section>}

      <details className="panel settings-panel wide-panel settings-sources">
        <summary>Where recipes come from</summary>
        <div className="source-list">
          {sources.map((source) => <div key={source.name}><span className="source-logo active">{source.name.slice(0, 1)}</span><div><strong>{source.name}</strong><small>{source.licenseId || "Prototype-approved · attributed"}</small></div><b>Cataloged</b></div>)}
          {!sources.length && <p>Load the recipe collection to see its sources.</p>}
        </div>
      </details>
    </div>
  );
}

export function RecipeDrawer({
  favorite, toggleFavorite,
  personalAmountsEditor,
  askAboutRecipe,
  recipe,
  candidate,
  plannedMeal,
  pantry,
  metric,
  setMetric,
  chefResult,
  close,
  addToPlan,
  addLabel,
  selectionError,
  start,
  eligibility,
  metadata,
}: {
  favorite?: boolean; toggleFavorite?: () => void;
  personalAmountsEditor?: import("react").ReactNode;
  askAboutRecipe?: () => void;
  recipe: Recipe;
  candidate?: DinnerCandidate;
  plannedMeal?: PlannedMeal;
  pantry: string[];
  metric: boolean;
  setMetric: (value: boolean) => void;
  chefResult: ChefResponse | null;
  close: () => void;
  addToPlan: () => void;
  addLabel: string;
  selectionError?: string;
  start: (steps: string[], method: string) => void;
  eligibility?: ReturnType<typeof evaluateRecipeConstraints>;
  metadata?: RecipeMetadata;
}) {
  const details = pantryDetails(recipe, pantry);
  const changes = chefResult?.chefChanges.filter((item) => item.recipeId === recipe.id) ?? [];
  const facts = chefResult?.sourceFacts.filter((item) => item.recipeId === recipe.id) ?? [];
  const directions = useMemo(() => instructionSections(recipe), [recipe]);
  const [directionIndex, setDirectionIndex] = useState(0);
  const activeDirection = directions[Math.min(directionIndex, directions.length - 1)];
  const originalIngredients = <><div className="drawer-section-heading"><h3>{plannedMeal ? "Original ingredients" : "Ingredients"}</h3><div className="unit-toggle"><button className={!metric ? "active" : ""} aria-pressed={!metric} onClick={() => setMetric(false)}>Original</button><button className={metric ? "active" : ""} aria-pressed={metric} onClick={() => setMetric(true)}>Metric</button></div></div>
    <ul className="ingredient-list">{recipe.ingredients.map((ingredient, index) => <li key={`${ingredient.name}-${index}`}><strong>{ingredient.name}</strong><small>{metricMeasure(ingredient.measure, metric)}</small></li>)}</ul></>;
  return (
    <Modal className="drawer-backdrop" labelledBy="recipe-title" close={close}>
      <article className="recipe-drawer">
        <header className="drawer-toolbar"><button className="drawer-close" onClick={close} aria-label="Close recipe">×</button></header>
        {recipe.image && <div className="drawer-hero"><img src={recipe.image} alt="" /></div>}
        <div className="drawer-content">
          <span className="eyebrow">{recipe.category}</span>
          <h2 id="recipe-title">{recipe.title}</h2>
          {candidate ? <DinnerEstimate compact {...candidate} /> : <p className="drawer-pantry-match">{details.matched.length} of {details.total} ingredient names match your pantry. Amounts haven’t been checked.</p>}
          {recipeIntroduction(recipe) && <p className="recipe-description">{recipeIntroduction(recipe)}</p>}
          {metadata?.coreDinner && <span className="core-badge">Core dinner · reviewed source record</span>}
          {eligibility && !eligibility.eligible && <p className="diet-note" role="alert">This recipe conflicts with your saved exclusions. Your saved dinner is unchanged. {eligibility.reasons.join(" ")}</p>}
          {Boolean(eligibility?.dietUnknowns.length) && <p className="diet-note">Diet not verified: {eligibility?.dietUnknowns.map((diet) => diet.replaceAll("_", " ")).join(", ")}</p>}
          {toggleFavorite && <button className="secondary-button" aria-pressed={Boolean(favorite)} onClick={toggleFavorite}>{favorite ? "Remove favorite" : "Save favorite"}</button>}
          {directions.length > 1 && (
            <div className="method-picker" aria-label="Choose cooking method">
              <span>Choose a method</span>
              <div>
                {directions.map((direction, index) => (
                  <button
                    className={index === directionIndex ? "active" : ""}
                    type="button"
                    aria-pressed={index === directionIndex}
                    key={`${direction.title}-${index}`}
                    onClick={() => setDirectionIndex(index)}
                  >
                    {direction.title}
                  </button>
                ))}
              </div>
            </div>
          )}
          {plannedMeal?.status === "cooked" && <p className="quantity-note">This dinner is already cooked. Starting again uses original recipe quantities; your saved dinner and pantry stay unchanged.</p>}
          {selectionError && <p role="alert" className="field-error">{selectionError}</p>}
          <div className="drawer-actions">{askAboutRecipe && <button className="secondary-button" onClick={askAboutRecipe}>Ask Chef about this recipe</button>}<button className="primary-button" onClick={() => activeDirection && start(activeDirection.steps, activeDirection.title)} disabled={!activeDirection}>{plannedMeal?.status === "cooked" ? "Start cooking again" : "Start cooking"}{activeDirection && directions.length > 1 ? ` · ${activeDirection.title}` : ""}</button><button className="secondary-button" disabled={eligibility && !eligibility.eligible} onClick={addToPlan}>{addLabel}</button></div>
          <p className="drawer-source-link">Source: <a href={recipe.sourceUrl} target={recipe.sourceUrl.startsWith("#") ? undefined : "_blank"} rel="noreferrer">{sourceLabel(recipe)}</a></p>
          {plannedMeal ? <section className="planned-amounts" aria-label="Planned dinner ingredients"><h3>Ingredients for your dinner</h3><p className="quantity-note">{dateLabel(plannedMeal.date)} · {plannedMeal.servings ? `${plannedMeal.servings} servings` : `${mealScale(plannedMeal)} recipe batches`}. Final amounts for this dinner; source directions below use original recipe quantities.</p><ul className="ingredient-list">{resolvedMealIngredients(plannedMeal).map((ingredient, index) => {
            const amount = `${ingredient.measure || "Amount needs review"}${ingredient.needsReview && mealScale(plannedMeal) !== 1 ? ` · review for ${mealScale(plannedMeal)} batches` : ""}`;
            return <li key={index}><strong>{ingredient.name}</strong><small>{amount}<span className="amount-basis">{mealAmountLabel(plannedMeal, index)}</span></small></li>;
          })}</ul><details className="original-ingredients"><summary>Original recipe quantities</summary>{originalIngredients}</details></section> : originalIngredients}
          {personalAmountsEditor}
          <div className="directions-heading">
            <div><h3>Source directions</h3>{activeDirection && directions.length > 1 && <span>{activeDirection.title} method</span>}</div>
            <small>{activeDirection?.steps.length ?? 0} steps</small>
          </div>
          {activeDirection ? (
            <ol className="instruction-list">{activeDirection.steps.map((step, index) => <li key={`${recipe.id}-${activeDirection.title}-step-${index}`}><span>{index + 1}</span><p>{step}</p></li>)}</ol>
          ) : (
            <div className="empty-directions">No source directions are available for this recipe.</div>
          )}
          <div className="source-citation">
            <span>Source citation</span>
            {Boolean(recipe.sourceNotes?.length) && <section aria-label="Original source notes"><h3>Original source notes</h3>{recipe.sourceNotes!.map((note, index) => <p key={index}>{note}</p>)}</section>}
            <p>From <a href={recipe.sourceUrl} target={recipe.sourceUrl.startsWith("#") ? undefined : "_blank"} rel="noreferrer">{sourceLabel(recipe)}</a>.</p>
            {recipe.source.licenseUrl && <p>License: <a href={recipe.source.licenseUrl} target="_blank" rel="noreferrer">{recipe.source.licenseId || "Source license"}</a>.</p>}
            {recipe.source.attributionText && <p>{recipe.source.attributionText}</p>}
            {facts.length > 0 && (
              <ul className="source-facts">
                {facts.map((fact, index) => <li key={`${fact.fact}-${index}`}>{fact.fact}</li>)}
              </ul>
            )}
          </div>
          {changes.length > 0 && <section className="changes-panel"><span className="eyebrow">Chef’s changes</span><h3>Adapted for your kitchen</h3>{changes.map((change, index) => <div key={`${change.change}-${index}`}><strong>{change.change}</strong><p>{change.reason}</p></div>)}</section>}
        </div>
      </article>
    </Modal>
  );
}

function ingredientGlyph(value: string) {
  const ingredient = tidyIngredient(value);
  if (ingredient.includes("chicken")) return "◒";
  if (ingredient.includes("rice") || ingredient.includes("pasta")) return "≋";
  if (ingredient.includes("tomato")) return "●";
  if (ingredient.includes("garlic") || ingredient.includes("onion")) return "◉";
  if (ingredient.includes("lemon")) return "◐";
  if (ingredient.includes("bean") || ingredient.includes("chickpea")) return "◆";
  return "•";
}
