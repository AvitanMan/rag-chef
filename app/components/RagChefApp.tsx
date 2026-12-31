"use client";

import { RecipesView } from "./RecipesView";
import { RecipeCard } from "./RecipeCard";
import { RecipeDrawer } from "./RecipeDrawer";
import { ChefView } from "./ChefView";
import { PersonalRecipeAmountsEditor } from "./PersonalRecipeAmountsEditor";
import { pantryRecipeFit, isBasicSeasoning } from "../lib/pantry-recipe-fit";
import { CatalogSetup } from "./CatalogSetup";
import { SettingsView } from "./SettingsView";
import { useAppSession } from "../lib/app-session";
import { householdDate } from "../lib/private-storage";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Recipe } from "../lib/recipe-types";
import { evaluateRecipeConstraints, normalizeConstraints } from "../lib/recipe-constraints";
import { availablePantryNames } from "../lib/kitchen-stock";
import { KitchenIcon } from "./KitchenIcon";
import { KitchenNavigation } from "./KitchenNavigation";
import { ThemeToggle } from "./ThemeToggle";
import { DinnerContext } from "./DinnerContext";
import { PantryImportPreview } from "./PantryImportPreview";
import { PantryBatchEditor } from "./PantryBatchEditor";
import { PantryView } from "./PantryView";
import { PantryDinnerResults } from "./PantryDinnerResults";
import { ReplaceDinnerDialog } from "./ReplaceDinnerDialog";
import { instantConstraints, useDinnerPortions, useDinnerSelection } from "../lib/use-dinner-selection";
import { useInstantDinnerPicks } from "../lib/use-instant-dinner-picks";
import { availableTonightIngredients, findPantryDinners, tonightSuggestionPantry } from "../lib/pantry-dinner";
import { normalizePantryLocation, type PantryLocationFilter } from "../lib/pantry-location";
import { constraintsForRecipeQuery } from "../lib/recipe-query";

import { Modal } from "./Modal";
import { DiscardCookingDialog } from "./DiscardCookingDialog";
import { CookingWorkspace } from "./CookingWorkspace";
import { UseSoonSummary, UseSoonResults } from "./UseSoon";
import { pantryDateGroups, rankUseSoonDinners, type PantryFilter } from "../lib/use-soon";
import { ChosenDinner } from "./ChosenDinner";
import { DinnerCompletionReview } from "./DinnerCompletionReview";
import { PurchasePreview } from "./PurchasePreview";
import { PurchaseStatus } from "./PurchaseStatus";
import { PurchaseHistory } from "./PurchaseHistory";
import { useShoppingPurchases } from "../lib/use-shopping-purchases";
import { chefMealReadiness } from "../lib/chef-context";
import { cookingHasRunningTimer } from "../lib/cooking-session";
import { LEGACY_RECIPES } from "../lib/legacy-recipes";
import { useChefComposer } from "../lib/use-chef-composer";
import { useChefConnection, type AISettings } from "../lib/use-chef-connection";
import { useChefRequest } from "../lib/use-chef-request";
import { useCookingWorkspace } from "../lib/use-cooking-workspace";
import { useKitchen } from "../lib/use-kitchen";
import { useKitchenHistory } from "../lib/use-kitchen-history";
import { useKitchenOverlayInset } from "../lib/use-kitchen-overlay-inset";
import { useKitchenRemovals } from "../lib/use-kitchen-removals";
import { usePantryAdd } from "../lib/use-pantry-add";
import { useViewScrollAndFocus } from "../lib/use-view-scroll-and-focus";
import { receiptMealFor } from "../lib/kitchen-navigation";
import type { ChefFlow, InstantDinnerContext, NavigationSection, OpenRecipeDetail, View } from "../lib/kitchen-navigation";
import { DEFAULT_COOKING_PROFILE, type CookingProfile, type PantryStock, type PlannedMeal, type PersonalRecipeAmounts } from "../lib/kitchen-types";
import { addDateDays, LEGACY_STORAGE_KEY, PREFERENCES_STORAGE_KEY, weekStart } from "../lib/kitchen-state";
import { undoMealProblem, pantryStockEligibility } from "../lib/quantities";
import { dateLabel } from "../lib/date-label";
import { DurablePlanView } from "./PlanView";
import { DurableShoppingView, type ShoppingReview } from "./ShoppingView";
import { recipePantryDetails as pantryDetails } from "../lib/recipe-browser";
import { useRecipeCatalog } from "../lib/use-recipe-catalog";
import { useRecipeBrowser } from "../lib/use-recipe-browser";
import { RecipeUpdate } from "./RecipeUpdate";
import { FillEmptyDaysDialog } from "./FillEmptyDaysDialog";
import { useReviewedDinners } from "../lib/use-reviewed-dinners";
import { PlanChat } from "./PlanChat";
import type { PantrySort } from "../lib/pantry-browser";

export { RecipeCard, RecipeDrawer };

function chefFlowContext(flow: ChefFlow): string {
  return JSON.stringify([flow.kind, flow.date, flow.kind === "discussion" ? [flow.recipe, flow.mealDate] : flow.kind === "pantry" ? flow.ingredients : null]);
}

const DEFAULT_PROFILE = DEFAULT_COOKING_PROFILE;

const DEFAULT_SETTINGS: AISettings = {
  provider: "ollama",
  ollamaModel: "qwen3.5:9b",
  openaiModel: "gpt-5.6-terra",
};

const STORAGE_KEY = PREFERENCES_STORAGE_KEY;

function focusStandaloneReview(heading: HTMLHeadingElement | null) {
  heading?.focus({ preventScroll: true });
}

export default function RagChefApp() {
  const { local: privateStorage, storageKey, session } = useAppSession();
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
  const { viewHeading, shoppingDinnerHeading, requestEntryFocus } = useViewScrollAndFocus(view);
  const kitchen = useKitchen(LEGACY_RECIPES);
  const dateGroups = useMemo(() => pantryDateGroups(kitchen.state.pantry, today), [kitchen.state.pantry, today]);
  const activeUseSoonId = dateGroups.soon.some(item => item.id === useSoonId) ? useSoonId : null;
  useEffect(() => {
    if (!kitchen.ready || !useSoonId || activeUseSoonId) return;
    const timer = window.setTimeout(() => setUseSoonId(null), 0);
    return () => window.clearTimeout(timer);
  }, [kitchen.ready, useSoonId, activeUseSoonId]);
  const kitchenRef = useRef(kitchen);
  useEffect(() => { kitchenRef.current = kitchen; }, [kitchen]);
  const { chefPortions, setChefPortions, patchDinner, changePortions } = useDinnerPortions(kitchen.command);
  const pantry = useMemo(() => availablePantryNames(kitchen.state.pantry, today), [kitchen.state.pantry, today]);
  const eligibleStock = useMemo(() => kitchen.state.pantry.filter(batch => pantryStockEligibility(batch, today).eligible), [kitchen.state.pantry, today]);
  const [selectedIngredients, setSelectedIngredients] = useState<string[]>([]);
  const [focusPantryPicks, setFocusPantryPicks] = useState(false);
  const [pantryManagementOpen, setPantryManagementOpen] = useState(false);
  const [pantryStorageChoice, setPantryStorageChoice] = useState<PantryLocationFilter>("all");
  const pantryStorage = normalizePantryLocation(pantryStorageChoice, kitchen.state.pantry);
  if (pantryStorageChoice !== pantryStorage) setPantryStorageChoice(pantryStorage);
  const pantryAdd = usePantryAdd({
    pantry: kitchen.state.pantry, today, command: kitchen.command,
    disabled: !kitchen.ready || Boolean(kitchen.conflict),
    onAdded: ({ ids, reviewed }) => {
      setPantryFilter("all");
      setPantrySearch("");
      if (reviewed) setPantryStorageChoice("all");
      setPantryFocusId(reviewed ? ids[0] ?? null : null);
    },
  });
  const { closePreview: closePantryPreview, added: pantryAddition, visibleAddedIds } = pantryAdd;
  const [undoNotice, setUndoNotice] = useState("");
  const { latestRemoval, earlierRemovals, removePantryItem, removeMeals, undoRemoval, dismissRemoval } =
    useKitchenRemovals({
      pantry: kitchen.state.pantry, meals: kitchen.state.meals,
      command: kitchen.command, onNotice: setUndoNotice,
    });
  const hasRemovals = Boolean(latestRemoval);
  const { recoveryRef, mobileNavRef } = useKitchenOverlayInset(hasRemovals);

  const profile = kitchen.state.cookingProfile ?? DEFAULT_PROFILE;
  const setProfile = (cookingProfile: CookingProfile) => { if (canEditProfile) kitchen.command({ type: "SetCookingProfile", profile: cookingProfile }); };
  const [settings, setSettings] = useState<AISettings>(DEFAULT_SETTINGS);
  const { changeProviderSettings, connectionStatus, connectionDetails, testConnection } =
    useChefConnection(settings, setSettings);
  const [planningNotice, setPlanningNotice] = useState("");
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const [recipeDrawer, setRecipeDrawer] = useState<OpenRecipeDetail | null>(null);
  const selectedRecipe = recipeDrawer?.recipe ?? null;
  const drawerInstant = recipeDrawer?.reference.instant;
  const drawerMealRef = recipeDrawer?.reference.meal;
  const drawerMeal = drawerMealRef && kitchen.state.meals[drawerMealRef.date]?.id === drawerMealRef.id
    ? kitchen.state.meals[drawerMealRef.date] : undefined;
  const [metric, setMetric] = useState(true);
  const [week, setWeek] = useState(() => weekStart(householdDate(session.household?.timezone)));
  const reviewed = useReviewedDinners({ kitchen, view, week, setPlanningNotice, setFocusDate });
  const { reviewFill, closeReview, recoverPendingFill, pendingFill, fillSaving, fillError } = reviewed;
  const [reviewDate, setReviewDate] = useState<string | null>(null);
  const purchases = useShoppingPurchases({ kitchen, week, today, active: view === "shop" });
  const { shoppingDinner, shoppingMeal, restoreShopping, shoppingCount, shoppingBadge, purchaseItems, reviewCount } = purchases;
  const receiptOrigin = shoppingMeal && receiptMealFor(shoppingDinner, kitchen.state.meals);
  const [shoppingReview, setShoppingReview] = useState<ShoppingReview | null>(null);
  const [batchToIdentify, setBatchToIdentify] = useState<{ snapshot: PantryStock; version: number; fallbackFocus: () => HTMLElement | null } | null>(null);
  const identifyReturnFocus = useRef<HTMLElement | null>(null);
  const chosenDinnerHeading = useRef<HTMLHeadingElement>(null);
  const focusCompletedMealId = useRef<string | null>(null);
  const onCompleted = useCallback((meal: PlannedMeal) => {
    focusCompletedMealId.current = meal.id;
    setRecipeDrawer(null);
    setChefFlow(current => ({ kind: "dinner", date: meal.date, origin: view === "plan" ? "plan" : current.origin }));
    setView("chef");
  }, [view]);
  const workspace = useCookingWorkspace({
    meals: kitchen.state.meals, pantry: kitchen.state.pantry, today,
    revision: kitchen.getRevision(), dispatch: kitchen.dispatch, recoverable: kitchen.recoverable,
    drawerMeal, closeDrawer: () => setRecipeDrawer(null), onCompleted,
  });
  const { cooking, cancelStart, cancelMethod, completionKind, plannedReview, pendingCookingStart } = workspace;
  const {
    cookingSession, cookingStorageNotice, recoverCookingSession, persistCookingSession,
    requestDiscard, discardReview, cookingConflict,
  } = workspace.progress;
  const [hydrated, setHydrated] = useState(false);
  const catalog = useRecipeCatalog(hydrated && kitchen.ready);
  const {
    catalogState, catalogRecipes, metadataByRecipeId, contentHashesByRecipeId, loadPlanningCatalog,
    mergeChefMetadata, metadataForRecipe, contentHashForRecipe,
  } = catalog;
  const chefRequest = useChefRequest({
    state: kitchen.state, kitchenRef, settings, today, catalogRecipes, cookingSession: cooking ? cookingSession : null,
    pinnedRecipe, chefMealDate, selectionDate, chefPortions, mergeChefMetadata,
    onDiscussion: (recipe, mealDate) => setChefFlow(current => ({ ...current, kind: "discussion", recipe, mealDate })),
  });
  const {
    askingChef, chefResult, chefTurns, chefError, localDiscoveryError, askChef,
    cancelChef, resetChefConversation, clearChefResult, clearChefError, clearChefDiscussion,
  } = chefRequest;
  const composer = useChefComposer(chefRequest, pinnedRecipe);
  const { query, setQuery, discoveryQuery, chefRefinements, resetChefComposer } = composer;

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
      recoverCookingSession();
      recoverPendingFill();
      setHydrated(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, [privateStorage, recoverPendingFill, recoverCookingSession]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      // Keep the old profile until its durable migration has actually saved.
      const previous = JSON.parse(privateStorage.getItem(STORAGE_KEY) ?? "{}");
      const legacyProfile = !kitchen.state.cookingProfile || kitchen.saveState !== "saved" ? previous.profile : undefined;
      privateStorage.setItem(STORAGE_KEY, JSON.stringify({ ...(legacyProfile ? { profile: legacyProfile } : {}), settings }));
    } catch { /* Kitchen recovery is managed separately from preferences. */ }
  }, [hydrated, settings, kitchen.state.cookingProfile, kitchen.saveState, privateStorage]);

  const constraints = useMemo(() => normalizeConstraints(profile), [profile]);
  const refinedConstraints = useMemo(() => chefRefinements.reduce((current, refinement) => constraintsForRecipeQuery(refinement, current), constraints), [chefRefinements, constraints]);
  const eligibilityFor = (recipe: Recipe) => evaluateRecipeConstraints(recipe, metadataForRecipe(recipe), constraints);
  const chosenDinner = kitchen.state.meals[dinnerDate];
  const displayedDinner = hydrated && view === "chef" && chefFlow.kind === "dinner" ? chosenDinner : undefined;
  const showChosenDinner = Boolean(displayedDinner);
  useEffect(() => {
    const heading = chosenDinnerHeading.current;
    if (!heading || !showChosenDinner || cooking || completionKind || focusCompletedMealId.current !== chosenDinner?.id) return;
    focusCompletedMealId.current = null;
    heading.focus();
  }, [showChosenDinner, chosenDinner?.id, cooking, completionKind]);
  // A purchase may remove the original action. In that case return to the updated heading.
  const returnToReceipt = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (view === "shop") {
      returnToReceipt.current = receiptOrigin?.completion?.id;
      return;
    }
    if (!returnToReceipt.current) return;
    if (displayedDinner?.completion?.id === returnToReceipt.current) {
      if (kitchen.saveState === "saving" || kitchen.saveState === "pending") return;
      const section = document.getElementById("next-dinner");
      (section?.querySelector("button") ?? section?.querySelector("h3") ?? chosenDinnerHeading.current)?.focus();
    }
    returnToReceipt.current = undefined;
  }, [view, receiptOrigin, displayedDinner, kitchen.saveState]);
  const instantScreen = view === "chef" && !pinnedRecipe && chefFlow.kind !== "pantry" && !showChosenDinner
    && !(activeUseSoonId && chefFlow.kind === "discovery") && !chefResult && !askingChef && !cooking;
  const discoveryError = instantScreen && localDiscoveryError ? localDiscoveryError : chefError;
  const failedPrompt = discoveryError?.localDiscovery ? discoveryError.prompt : undefined;
  const instantContext = useMemo<InstantDinnerContext>(() => ({ date: dinnerDate, portions: chefPortions ? Number(chefPortions) : null,
    refinements: chefRefinements, failedPrompt }), [dinnerDate, chefPortions, chefRefinements, failedPrompt]);
  const localConstraints = useMemo(() => instantConstraints(instantContext, constraints), [instantContext, constraints]);
  const { instantCandidates, rankingPending, rankingError, retryRanking } = useInstantDinnerPicks({
    active: instantScreen, ready: kitchen.ready && catalogState === "ready",
    recipes: catalogRecipes, kitchen: kitchen.state, today, date: dinnerDate, portions: instantContext.portions,
    metadata: metadataByRecipeId, constraints: localConstraints, contentHashesByRecipeId,
  });
  const { browser, measuredCollection, collectionCandidatesById, resetRecipeBrowser } = useRecipeBrowser({
    active: view === "recipes", catalogRecipes, metadataByRecipeId, contentHashesByRecipeId, constraints,
    kitchen: kitchen.state, eligibleStock, today, dinnerDate, portions: chefPortions ? Number(chefPortions) : null,
  });

  const weekDates = useMemo(() => Array.from({ length: 7 }, (_, index) => addDateDays(week, index)), [week]);
  const weekMeals = useMemo(() => weekDates.flatMap((date) => kitchen.state.meals[date] ? [kitchen.state.meals[date]] : []), [kitchen.state.meals, weekDates]);
  const pantryBadge = { value: pantry.length, text: `${pantry.length} ${pantry.length === 1 ? "ingredient" : "ingredients"}` };
  function recipeAllowed(recipe: Recipe, date = dinnerDate) {
    if (view === "chef" && chefFlow.kind === "pantry") return findPantryDinners([recipe], chefFlow.ingredients, kitchen.state.pantry, today, metadataByRecipeId, constraints, { date }).matches.length > 0;
    return evaluateRecipeConstraints(recipe, metadataForRecipe(recipe), view === "chef" && !pinnedRecipe ? refinedConstraints : constraints).eligible;
  }

  const pantryDinnerKeys = chefFlow.kind === "pantry" ? chefFlow.ingredients : selectedIngredients;
  const pantryDinners = useMemo(() => view === "chef" && chefFlow.kind === "pantry"
    ? findPantryDinners(catalogRecipes, pantryDinnerKeys, kitchen.state.pantry, today, metadataByRecipeId, constraints, {
      date: dinnerDate, portions: chefPortions ? Number(chefPortions) : null, meals: kitchen.state.meals,
      personalRecipeAmounts: kitchen.state.personalRecipeAmounts, contentHashesByRecipeId,
    }) : { picks: [], matches: [] },
    [view, chefFlow.kind, catalogRecipes, pantryDinnerKeys, kitchen.state.pantry, kitchen.state.meals, kitchen.state.personalRecipeAmounts, today, dinnerDate, chefPortions, metadataByRecipeId, constraints, contentHashesByRecipeId]);

  const {
    selectionNotice, clearSelectionNotice, cancelReplacement, replacement, chooseMeal, addRecipeToPlan,
    dinnerCandidateFor, canOpenRecipe, drawerUnavailable,
  } = useDinnerSelection({
    kitchen, catalog, constraints, today, flow: chefFlow, chefPortions, recipeDrawer, recipeAllowed,
    instant: instantScreen ? instantContext : undefined, instantCandidates,
    pantry: view === "chef" && chefFlow.kind === "pantry" ? { keys: chefFlow.ingredients, matches: pantryDinners.matches } : undefined,
    collection: measuredCollection ? collectionCandidatesById : undefined,
    onReplace: () => setRecipeDrawer(null),
    onSaved(date, fromTemplate) {
      setUseSoonId(null); setRecipeDrawer(null); setReviewDate(null);
      setChefPortions(""); clearChefResult(); clearChefError(); cancelMethod();
      setWeek(weekStart(date)); setPlanningNotice(`Dinner saved for ${dateLabel(date)}.`);
      if (fromTemplate && view === "plan") setFocusDate(date);
      else { setChefFlow({ kind: "dinner", date, origin: view === "recipes" || view === "plan" ? view : chefOrigin }); setView("chef"); }
    },
  });

  const restoreDetail = useCallback((detail: OpenRecipeDetail | null) => {
    setRecipeDrawer(detail);
    if (detail) {
      cancelReplacement();
      cancelStart();
    }
  }, [cancelReplacement, cancelStart]);

  const restoreSection = useCallback((restored: NavigationSection, currentDate: string) => {
    cancelChef();
    if (chefFlowContext(chefFlowRef.current) !== chefFlowContext(restored.flow)) {
      resetChefConversation();
      resetChefComposer(); setChefPortions("");
    }
    cancelReplacement(); setShoppingReview(null); setBatchToIdentify(null); cancelMethod();
    requestEntryFocus(restored.view === "shop" && restored.shoppingDinner?.receipt ? "shop" : null);
    closePantryPreview(); closeReview();
    if (restored.week) setWeek(restored.week);
    restoreShopping(restored.shoppingDinner ?? null);
    setToday(currentDate); setView(restored.view); setChefFlow(restored.flow); setFocusPantryPicks(false);
    if (restored.pantryIngredients) setSelectedIngredients(restored.pantryIngredients);
    else if (restored.flow.kind === "pantry") setSelectedIngredients(restored.flow.ingredients);
    if (restored.view === "pantry") setPantryStorageChoice(restored.pantryLocation ?? "all");
    setUseSoonId(restored.useSoonId); setPantryFilter(restored.pantryFilter); setPantryFocusId(restored.pantryFocusId);
  }, [cancelReplacement, cancelMethod, closeReview, restoreShopping, cancelChef, resetChefConversation, resetChefComposer, setChefPortions, closePantryPreview, requestEntryFocus]);

  const { closeRecipe } = useKitchenHistory({
    hydrated, kitchenRef, catalogRecipes, view, chefFlow, useSoonId, activeUseSoonId, pantryFilter, pantryFocusId,
    selectedIngredients, pantryStorage, week, shoppingDinner, recipeDrawer,
    onRestoreDetail: restoreDetail, onRestoreSection: restoreSection,
  });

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
    requestEntryFocus("chef");
    setChefFlow({ kind: "pantry", date: null, origin: "pantry", ingredients: [...selectedIngredients] });
    clearSelectionNotice(); setView("chef");
  }

  function focusChefRecipe(recipe: Recipe, mealDate?: string) {
    cancelChef(); clearChefError(); composer.clearRefinements();
    if (pinnedRecipe?.id !== recipe.id || chefMealDate !== (mealDate ?? null)) { clearChefDiscussion(); setQuery(""); }
    if (mealDate) setChefPortions(kitchen.state.meals[mealDate]?.servings ? String(kitchen.state.meals[mealDate].servings) : "");
    setChefFlow({ kind: "discussion", recipe, mealDate: mealDate ?? null, date: mealDate ?? selectionDate, origin: view === "plan" || view === "recipes" ? view : chefOrigin });
    setRecipeDrawer(null); setView("chef");
  }

  function newDinnerSearch() {
    setUseSoonId(null);
    cancelChef(); resetChefConversation(); resetChefComposer();
    setChefPortions(""); cancelMethod();
    setChefFlow(current => ({ kind: "discovery", date: current.date, origin: current.origin }));
  }

  function showDinner(date = selectionDate ?? today, origin?: ChefFlow["origin"]) {
    setUseSoonId(null);
    cancelChef(); clearChefResult(); clearChefError(); setQuery(""); cancelMethod();
    setChefFlow(current => ({ kind: "dinner", date, origin: origin ?? current.origin })); setView("chef");
  }

  function changeDinnerDate(date: string) {
    const comparingPicks = instantScreen && (chefFlow.kind === "discovery" || Boolean(chefPortions));
    cancelChef();
    setChefFlow(current => current.kind === "pantry" ? { ...current, date }
      : { kind: activeUseSoonId || comparingPicks ? "discovery" : "dinner", date, origin: current.origin });
    clearChefResult();
    if (chefFlow.kind !== "pantry" && !measuredCollection && !instantScreen) setChefPortions("");
    cancelMethod();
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

  function identifyChickpeaBatch(batch: PantryStock, trigger: HTMLButtonElement, fallbackFocus: () => HTMLElement | null) {
    const snapshot = kitchen.state.pantry.find(item => item.id === batch.id);
    if (!snapshot) return;
    identifyReturnFocus.current = trigger;
    setBatchToIdentify({ snapshot: { ...snapshot }, version: 0, fallbackFocus });
  }

  function closeBatchIdentification() {
    if (!identifyReturnFocus.current?.isConnected || !identifyReturnFocus.current.getClientRects().length) {
      identifyReturnFocus.current = batchToIdentify?.fallbackFocus() ?? null;
    }
    setBatchToIdentify(null);
  }

  function toggleFavorite(recipeId: string) {
    kitchen.command({ type: "SetFavorite", recipeId, favorite: !kitchen.state.favoriteRecipeIds?.includes(recipeId) });
  }

  function chooseDay(date: string) {
    if (kitchen.state.meals[date]?.locked || kitchen.state.meals[date]?.status === "cooked") return;
    newDinnerSearch(); setChefFlow({ kind: "discovery", date, origin: "plan" });
    clearSelectionNotice(); setReviewDate(null); setView("chef");
  }

  function navigate(next: View) {
    closeReview();
    if (next === "chef" && (view === "plan" || view === "recipes")) setChefFlow(current => ({ ...current, origin: view }));
    clearSelectionNotice(); cancelReplacement(); setReviewDate(null); setFocusPantryPicks(false); setView(next);
  }

  function openShopping(meal?: PlannedMeal, from?: PlannedMeal) {
    requestEntryFocus(meal?.status === "planned" ? "shop" : null);
    if (meal) setWeek(weekStart(meal.date));
    purchases.openForMeal(meal, from);
    navigate("shop");
  }

  function backFromChef() {
    if (chefOrigin === "pantry") navigate("pantry");
    else if (chefOrigin === "plan") {
      const date = selectionDate;
      navigate("plan");
      if (date) { setWeek(weekStart(date)); setFocusDate(date); }
    } else navigate("recipes");
  }

  function cookMeal(date: string) {
    workspace.cookMeal(date, showDinner);
  }


  function openRecipe(recipe: Recipe) {
    if (!canOpenRecipe(recipe)) return;
    setRecipeDrawer({ recipe, reference: { recipeId: recipe.id, ...(instantScreen ? { instant: instantContext } : {}) } });
  }

  function openMealRecipe(meal: PlannedMeal | undefined) {
    if (meal?.recipe) setRecipeDrawer({ recipe: meal.recipe, reference: { recipeId: meal.recipeId, meal: { date: meal.date, id: meal.id } } });
  }

  function undoCooked(date: string) {
    const problem = undoMealProblem(kitchen.state, date);
    setUndoNotice(problem);
    const meal = kitchen.state.meals[date];
    if (!problem && meal && !kitchen.command({ type: "UndoDinner", date, expectedMealId: meal.id, expectedCompletionId: meal.completion?.id ?? null })) {
      setUndoNotice("Undo was not applied. Resolve pending kitchen changes and try again.");
    }
  }

  const recommendationIds = new Set(
    chefResult?.recommendations.map((item) => item.recipeId) ?? [],
  );
  const visibleRecipes = view !== "chef" || chefFlow.kind === "pantry" ? [] : pinnedRecipe
    ? [pinnedRecipe].filter(recipe => recipeAllowed(recipe))
    : chefResult
    ? chefResult.recipes.filter((recipe) => recommendationIds.has(recipe.id) && recipeAllowed(recipe))
    : instantCandidates?.map(candidate => candidate.recipe) ?? [];
  const stockDate = dinnerDate > today ? dinnerDate : today;
  const selectedTonightPantry = useMemo(() => tonightSuggestionPantry(kitchen.state.pantry, stockDate, pantryDinnerKeys),
    [kitchen.state.pantry, stockDate, pantryDinnerKeys]);
  const dinnerFreezerPantry = useMemo(() => kitchen.state.pantry.filter(stock => stock.location === "freezer" && pantryStockEligibility(stock, stockDate).eligible), [kitchen.state.pantry, stockDate]);
  const collectionPantry = useMemo(() => tonightSuggestionPantry(kitchen.state.pantry, stockDate), [kitchen.state.pantry, stockDate]);
  const chosenReadiness = useMemo(() => {
    if (!showChosenDinner || !chosenDinner?.recipe || chosenDinner.status === "cooked") return null;
    const reserved = Object.values(kitchen.state.meals).filter(meal => meal.id !== chosenDinner.id && weekStart(meal.date) === weekStart(dinnerDate));
    return chefMealReadiness(chosenDinner, { today, targetDate: dinnerDate, pantry: kitchen.state.pantry, meals: reserved }, "planning", true);
  }, [showChosenDinner, chosenDinner, dinnerDate, kitchen.state.meals, kitchen.state.pantry, today]);
  const useSoonResult = useMemo(() => activeUseSoonId && view === "chef" && chefFlow.kind === "discovery"
    ? rankUseSoonDinners({ kitchen: kitchen.state, selectedId: activeUseSoonId, today, date: dinnerDate,
      portions: chefPortions ? Number(chefPortions) : null, recipes: catalogRecipes, metadata: metadataByRecipeId, constraints, contentHashesByRecipeId }) : null,
    [activeUseSoonId, view, chefFlow.kind, kitchen.state, today, dinnerDate, chefPortions, catalogRecipes, metadataByRecipeId, constraints, contentHashesByRecipeId]);
  const addDinnerLabel = dinnerDate === today ? "Choose for tonight" : `Choose for ${dateLabel(dinnerDate, { weekday: "long" })}`;
  const pantryResultsTitle = dinnerDate === today ? "Dinner ideas for tonight" : `Dinner ideas for ${dateLabel(dinnerDate, { weekday: "long" })}`;
  const useSoonSummary = !pinnedRecipe && !useSoonResult && chefFlow.kind !== "pantry" && hydrated && kitchen.ready && <UseSoonSummary items={dateGroups.soon} pastCount={dateGroups.past.length} select={selectUseSoon} review={reviewPantry} />;
  const showingPantryResults = view === "chef" && chefFlow.kind === "pantry";
  const dinnerContext = <DinnerContext
    key={pinnedRecipe?.id ?? "search"}
    date={dinnerDate}
    hasSelectedDate={Boolean(selectionDate)}
    hydrated={hydrated}
    meal={displayedDinner}
    pinnedRecipe={pinnedRecipe}
    previewPortions={chefPortions}
    onDateChange={changeDinnerDate}
    onPortionsChange={value => { cancelChef(); changePortions(value, displayedDinner); clearChefResult(); }}
  />;
  const completionReview = completionKind === "standalone" ? <section className="completion-review" aria-label="Complete cooking">
    <h2 ref={focusStandaloneReview} tabIndex={-1}>Finished cooking?</h2>
    <p>{cookingSession?.plannedMeal?.status === "cooked" ? "This dinner is already marked cooked. Your saved dinner and pantry stay unchanged." : "This recipe was not attached to a saved dinner. Your plan and pantry stay as entered."}</p>
    <button className="secondary-button" onClick={workspace.cancelCompletion}>Back to directions</button>
    <button className="primary-button" onClick={() => workspace.finishStandalone(() => {
      if (showChosenDinner && chosenDinner.status === "cooked" && cookingSession?.recipe.id === chosenDinner.recipeId) {
        focusCompletedMealId.current = chosenDinner.id;
      }
    })}>Finish session</button>
  </section>
    : plannedReview ? <DinnerCompletionReview {...plannedReview} cancel={workspace.cancelCompletion}
      cancelLabel={cooking ? "Back to directions" : "Back to Plan"} retry={kitchen.retrySave} /> : null;

  // The server renders these buttons before React can handle the first navigation.
  const navigationButtons = (
    <KitchenNavigation view={view} disabled={!hydrated} navigate={navigate} openShopping={openShopping}
      shoppingBadge={shoppingBadge} pantryBadge={pantryBadge} />
  );

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="rail-masthead">
          <button className="brand" disabled={!hydrated} onClick={() => navigate("chef")}>
            <span className="brand-mark" aria-hidden="true">R</span>
            <strong>RAG Chef</strong>
          </button>
          <p>Cook with what you have</p>
        </div>

        <nav className="side-nav" aria-label="Main navigation">
          {navigationButtons}
        </nav>

        <div className="source-mini" id="source-note">
          <div>
            <strong>Approved catalog</strong>
            <small>{hosted ? "Shared recipes + catalog fallback" : "Persistent recipes + local fallback"}</small>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <h1 ref={viewHeading} tabIndex={-1}>{showingPantryResults ? pantryResultsTitle : viewTitle(view)}</h1>
          </div>
          <div className="topbar-actions">
            <span className="save-indicator" role="status" title={kitchen.status}>{kitchen.saveState === "saved" ? "Saved" : kitchen.saveState === "loading" ? "Loading…" : kitchen.saveState === "saving" || kitchen.saveState === "pending" ? "Saving…" : kitchen.saveState === "offline" ? "Offline" : kitchen.saveState === "conflict" ? "Save conflict" : "Save failed"}</span>
            <ThemeToggle />
            <button className="secondary-button settings-toggle" disabled={!hydrated} aria-label="Settings" aria-current={view === "settings" ? "page" : undefined} onClick={() => setView("settings")}><KitchenIcon name="settings" /></button>
          </div>
        </header>

        {kitchen.purchaseRecovery && <PurchaseStatus
          key={kitchen.purchaseRecovery.commandId}
          recovery={kitchen.purchaseRecovery}
          backupAvailable={kitchen.backupAvailable}
          retry={kitchen.saveState === "offline" || kitchen.saveState === "error" ? kitchen.retrySave : undefined}
          dismiss={() => {
            if (!kitchen.purchaseRecovery) return;
            kitchen.dismissPurchaseRecovery(kitchen.purchaseRecovery.commandId);
            viewHeading.current?.focus();
          }}
        />}

        {latestRemoval && <section ref={recoveryRef} className="removal-recovery" aria-label="Recently removed">
          <div className="removal-message">
            <span role="status">{latestRemoval.label}</span>
            <div>
              <button className="secondary-button" disabled={!kitchen.ready} onClick={() => undoRemoval(latestRemoval)}>Undo</button>
              <button className="text-button" aria-label="Dismiss latest removal" onClick={() => dismissRemoval(latestRemoval.id)}>Dismiss</button>
            </div>
          </div>
          {earlierRemovals.length > 0 && <details>
            <summary>Earlier removals ({earlierRemovals.length})</summary>
            <div className="earlier-removals">
              {earlierRemovals.map(removal => <div className="removal-message" key={removal.id}>
                <span>{removal.label}</span>
                <button className="secondary-button" disabled={!kitchen.ready} onClick={() => undoRemoval(removal)}>Undo</button>
                <button className="text-button" aria-label={`Dismiss ${removal.label}`} onClick={() => dismissRemoval(removal.id)}>Dismiss</button>
              </div>)}
            </div>
          </details>}
          {undoNotice && <p role="status">{undoNotice}</p>}
        </section>}

        {kitchen.purchaseRecovery?.status !== "pending" && (kitchen.saveState === "offline" || kitchen.saveState === "error" || !kitchen.backupAvailable) && <div className="inline-confirm" role="alert"><span>{kitchen.status}{!kitchen.backupAvailable && ` Browser backup is unavailable; keep this tab open until saved to ${hosted ? "the shared kitchen" : "this Mac"}.`}</span><button className="secondary-button" onClick={kitchen.retrySave}>Retry save</button></div>}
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
            reviewed.retrySave();
          }}>Retry dinner save</button>
        </div>}
        {cookingStorageNotice && <p className="quantity-note" role="alert">{cookingStorageNotice}</p>}
        {cookingSession && (
          <CookingWorkspace
            key={cookingSession.id}
            session={cookingSession}
            visible={cooking}
            resume={workspace.resume}
            discard={requestDiscard}
            chefBusy={askingChef}
            earlierAdvice={chefRequest.earlierAdvice}
            chefUnavailable={kitchen.saveState === "saved" ? "" : kitchen.status}
            chefError={chefError?.message ?? ""}
            chefReply={chefResult?.resolvedContext?.purpose === "cooking" && chefResult.resolvedContext.recipeId === cookingSession.recipe.id
              && chefResult.resolvedContext.mealId === cookingSession.plannedMeal?.id ? chefResult : null}
            askChefStep={(question) => {
              const meal = cookingSession.plannedMeal;
              if (pinnedRecipe?.id !== cookingSession.recipe.id || chefMealDate !== (meal?.date ?? null)) { clearChefDiscussion(); }
              setChefFlow(current => ({ kind: "discussion", recipe: cookingSession.recipe, mealDate: meal?.date ?? null, date: meal?.date ?? today, origin: current.origin }));
              setChefPortions(meal?.servings ? String(meal.servings) : "");
              void askChef(question, { cooking: cookingSession });
            }}
            onChange={persistCookingSession}
            completionReview={completionReview ?? undefined}
            finish={workspace.finish}
            close={workspace.close}
          />
        )}
        {kitchen.recoveryCandidates.length > 0 && <details className="panel recovery-panel"><summary>Unsaved kitchens found ({kitchen.recoveryCandidates.length})</summary><p>Review a saved browser draft before replacing the kitchen in this tab. Other tabs keep their work.</p>{kitchen.recoveryCandidates.map((draft) => <article className="recovery-candidate" key={draft.id}><strong>{draft.reason === "before-restore" && "Before restore · "}{draft.updatedAt ? new Date(draft.updatedAt).toLocaleString() : "Time unknown"}</strong><p>{draft.pantryCount} pantry rows, {draft.mealCount} dinners</p><p className="quantity-note">Compared with this kitchen: {draft.differences.pantryAdded} pantry rows added, {draft.differences.pantryRemoved} removed, {draft.differences.pantryChanged} changed; {draft.differences.mealsAdded} dinners added, {draft.differences.mealsRemoved} removed, {draft.differences.mealsChanged} changed; {draft.differences.favoritesChanged} favorites changed; {draft.differences.personalAmountsChanged} personal amount sets changed; {draft.differences.shoppingCyclesChanged} purchase cycles changed; {draft.differences.shoppingPurchasesChanged} purchase receipts changed.{draft.differences.cookingProfileChanged && " Cooking preferences differ."}{!draft.differences.cookingProfileChanged ? "" : " Review allergies and equipment after recovery."}</p><div className="modal-actions"><button className="secondary-button" disabled={kitchen.busy} onClick={() => { if (kitchen.recoverDraft(draft.id)) setView("plan"); }}>Recover this draft</button><button className="text-button" disabled={kitchen.busy} onClick={() => kitchen.discardDraft(draft.id)}>Discard this draft</button></div></article>)}</details>}
        <fieldset className="kitchen-workspace" disabled={!kitchen.ready}>

        {(view === "recipes" || view === "chef") && <>
          {chefFlow.kind === "discovery" && chosenDinner && <div className="inline-confirm" role="status"><span>Choosing a replacement for {dateLabel(dinnerDate)}. Your saved dinner stays until you confirm.</span><button className="secondary-button" onClick={() => showDinner()}>Cancel change</button></div>}
          {selectionDate && !chosenDinner && <p className="quantity-note" role="status">Choosing dinner for {dateLabel(selectionDate, { weekday: "long", month: "long", day: "numeric" })}.</p>}
          {chefFlow.kind === "discovery" && selectionDate && !chosenDinner && chefOrigin === "plan" && <button className="secondary-button" onClick={() => { cancelChef(); setChefFlow({ kind: "dinner", date: null, origin: "plan" }); navigate("plan"); }}>Cancel selection</button>}
          {selectionNotice && <p role="alert">{selectionNotice}</p>}
        </>}

        {view === "chef" && (<>
          <div className="discovery-navigation">
            <button className="text-button flow-back" onClick={backFromChef}>{chefOrigin === "pantry" ? "Back to pantry" : chefOrigin === "plan" ? "Back to plan" : chefOrigin === "recipes" ? "Back to Recipes" : "Browse recipes"}</button>
            {chefOrigin === "plan" && <button className="text-button" onClick={() => navigate("recipes")}>Browse recipes</button>}
            {pinnedRecipe && chosenDinner && <button className="secondary-button" onClick={() => showDinner()}>Back to dinner</button>}
            {!showChosenDinner && (pinnedRecipe || discoveryQuery) && <button className="text-button" onClick={newDinnerSearch}>New dinner search</button>}
          </div>
          {showChosenDinner && chosenDinner ? <div className="dinner-spread">
            {planningNotice && <p role="status">{planningNotice}</p>}
            <ChosenDinner key={chosenDinner.id} meal={chosenDinner} today={today} readiness={chosenReadiness} heading={chosenDinnerHeading}
              compareRecipe={<RecipeUpdate meal={chosenDinner} kitchen={kitchen} session={cookingSession}
                onSaved={() => { cancelMethod(); clearChefResult(); setPlanningNotice("Updated the saved recipe and weekly shopping list."); }} />}
              confirmedKitchen={kitchen.saveState === "saved" ? kitchen.state : null}
              focusOnMount={!cookingSession || Boolean(selectionDate || chefOrigin)}
              eligibility={chosenDinner.recipe ? eligibilityFor(chosenDinner.recipe) : undefined}
              saveCitrus={(review, count) => kitchen.command({ type: "SetDinnerCitrusChoice", date: chosenDinner.date, expectedMealId: chosenDinner.id, fruit: review.fruit, basis: review.basis, count, today })}
              saveChickpea={(review, form, useSavedAmount) => kitchen.command({ type: "SetDinnerChickpeaChoice", date: chosenDinner.date, expectedMealId: chosenDinner.id,
                ingredientIndex: review.ingredientIndex, expectedBasis: review.basis, form, useSavedAmount })}
              identifyBatch={identifyChickpeaBatch}
              patch={patch => patchDinner(chosenDinner.date, chosenDinner.id, patch)} cook={() => cookMeal(chosenDinner.date)} change={newDinnerSearch}
              details={() => openMealRecipe(chosenDinner)}
              shop={() => openShopping(chosenDinner)} shopNext={meal => openShopping(meal, chosenDinner)}
              undo={() => undoCooked(chosenDinner.date)}
              favorite={kitchen.state.favoriteRecipeIds?.includes(chosenDinner.recipeId) ?? false}
              toggleFavorite={() => toggleFavorite(chosenDinner.recipeId)}
              {...workspace.methodSelection(chosenDinner)} />
            <div className="dinner-margin">{dinnerContext}{useSoonSummary}</div>
          </div> : chefFlow.kind === "pantry" ? <PantryDinnerResults
            context={dinnerContext} title={pantryResultsTitle}
            picks={pantryDinners.picks} matches={pantryDinners.matches} removePick={removeDinnerPick}
            catalogState={catalogState} change={() => navigate("pantry")} retry={() => void loadPlanningCatalog()}
            browse={() => { resetRecipeBrowser(); navigate("recipes"); }}
            setup={catalogRecipes.length === 0 ? <CatalogSetup loaded={loadPlanningCatalog} /> : undefined}
            comparison={{ kitchen, date: dinnerDate, today, portions: instantContext.portions, choose: chooseMeal, selectedKeys: pantryDinnerKeys,
              metadata: metadataByRecipeId, constraints, contentHashesByRecipeId }}
            renderCard={(candidate, compare) => <RecipeCard compare={compare} recipe={candidate.recipe} details={pantryDetails(candidate.recipe, selectedTonightPantry)} pantryFit={pantryRecipeFit(candidate.recipe, selectedTonightPantry, dinnerFreezerPantry)} pantryPicks={candidate} candidate={candidate} featured={false}
              metadata={metadataByRecipeId[candidate.recipe.id]} dietUnknowns={eligibilityFor(candidate.recipe).dietUnknowns}
              open={() => openRecipe(candidate.recipe)} add={() => addRecipeToPlan(candidate.recipe)} addLabel={addDinnerLabel}
              favorite={kitchen.state.favoriteRecipeIds?.includes(candidate.recipe.id)} toggleFavorite={() => toggleFavorite(candidate.recipe.id)} />} /> : useSoonResult ? <>
            {dinnerContext}
            <UseSoonResults key={activeUseSoonId} result={useSoonResult} clear={newDinnerSearch}
              review={() => reviewPantry("soon", activeUseSoonId ?? undefined)}
              browse={() => { setUseSoonId(null); navigate("recipes"); }} catalogState={catalogState} retry={() => void loadPlanningCatalog()}
              renderCard={candidate => <RecipeCard recipe={candidate.recipe} details={pantryDetails(candidate.recipe, eligibleStock)}
                featured={false} readiness={candidate.readiness} metadata={metadataByRecipeId[candidate.recipe.id]}
                dietUnknowns={candidate.eligibility.dietUnknowns} open={() => openRecipe(candidate.recipe)}
                askAboutRecipe={() => focusChefRecipe(candidate.recipe)}
                add={() => addRecipeToPlan(candidate.recipe)} addLabel={addDinnerLabel} />} />
          </> : catalogState === "ready" && catalogRecipes.length === 0 && !pinnedRecipe ? <><CatalogSetup loaded={loadPlanningCatalog} />{useSoonSummary}</> : <ChefView key={pinnedRecipe?.id ?? "discovery"} dinnerContext={dinnerContext} useSoon={useSoonSummary}
            pinnedRecipe={pinnedRecipe}
            turns={chefTurns}
            refinements={pinnedRecipe ? [] : chefRefinements}
            changeRefinements={composer.changeRefinements}
            pantry={pantry}
            pantryItems={eligibleStock}
            pantryDraft={pantryAdd.draft}
            setPantryDraft={pantryAdd.setDraft}
            query={query}
            composerError={composer.composerError}
            setQuery={setQuery}
            addPantryItem={pantryAdd.addFromChef}
            pantryError={pantryAdd.error}
            reviewPantryItem={(id) => reviewPantry("all", id)}
            askChef={composer.submitQuestion}
            askingChef={askingChef}
            refining={composer.refining}
            cancelChef={composer.cancelQuestion}
            chefResult={chefResult}
            chefError={discoveryError?.message ?? ""}
            retryChef={() => composer.retryQuestion(discoveryError?.prompt)}
            recipes={visibleRecipes}
            instantCandidates={instantCandidates}
            rankingPending={rankingPending}
            rankingError={rankingError}
            retryRanking={retryRanking}
            catalogState={catalogState}
            catalogEmpty={catalogRecipes.length === 0}
            retryCatalog={() => void loadPlanningCatalog()}
            openRecipe={openRecipe}
            askAboutRecipe={focusChefRecipe}
            addRecipeToPlan={addRecipeToPlan}
            addLabel={addDinnerLabel}
            detailsFor={(recipe) => pantryDetails(recipe, eligibleStock)}
            fitFor={instantScreen ? recipe => pantryRecipeFit(recipe, collectionPantry, dinnerFreezerPantry) : undefined}
            eligibilityFor={(recipe) => evaluateRecipeConstraints(recipe, metadataForRecipe(recipe), instantScreen ? localConstraints : refinedConstraints)}
            metadataForRecipe={metadataForRecipe}
          />}
        </>)}

        {view === "pantry" && (
          <PantryView kitchen={kitchen}
            pantry={kitchen.state.pantry} meals={Object.values(kitchen.state.meals)} week={week}
            setWeek={(value) => { setWeek(value); setPlanningNotice(""); reviewed.clearReasons(); setReviewDate(null); }}
            reviewMeal={(date) => showDinner(date)}
            error={pantryAdd.error} notice={pantryAdd.notice} addedIds={pantryAddition.ids}
            selectedIngredients={selectedIngredients} toggleIngredient={toggleTonightIngredient} focusPicks={focusPantryPicks}
            findDinners={findTonightDinners} clearSelection={() => setSelectedIngredients([])}
            managementOpen={pantryManagementOpen} setManagementOpen={setPantryManagementOpen}
            storage={pantryStorage} setStorage={setPantryStorageChoice}
            today={today} filter={pantryFilter} setFilter={setPantryFilter} focusId={pantryFocusId} focusRequest={pantryFocusRequest} select={selectUseSoon}
            search={pantrySearch} setSearch={setPantrySearch} sort={pantrySort} setSort={setPantrySort}
            draft={pantryAdd.draft}
            setDraft={pantryAdd.setDraft}
            draftLocations={pantryAdd.draftLocations}
            setDraftLocation={pantryAdd.setDraftLocation}
            add={pantryAdd.addRows}
            remove={removePantryItem}
            command={kitchen.command}
          />
        )}

        {view === "recipes" && (
          <RecipesView
            browser={browser}
            catalogState={catalogState}
            loadPlanningCatalog={loadPlanningCatalog}
            showExclusions={profile.allergies.length > 0 || constraints.diets.length > 0 || constraints.equipmentSpecified}
            dinnerContext={dinnerContext}
            askChef={() => { newDinnerSearch(); setChefFlow(current => ({ ...current, origin: "recipes" })); navigate("chef"); }}
            renderCard={recipe => <RecipeCard key={recipe.id} recipe={recipe} metadata={metadataByRecipeId[recipe.id]} details={pantryDetails(recipe, eligibleStock)}
              pantryFit={measuredCollection ? pantryRecipeFit(recipe, collectionPantry, dinnerFreezerPantry) : pantryRecipeFit(recipe, eligibleStock)}
              candidate={collectionCandidatesById.get(recipe.id)}
              dietUnknowns={eligibilityFor(recipe).dietUnknowns} featured={false} open={() => openRecipe(recipe)} add={() => addRecipeToPlan(recipe)} addLabel={browser.collection === "recent" ? addDinnerLabel.replace("Choose", "Cook again") : addDinnerLabel} favorite={kitchen.state.favoriteRecipeIds?.includes(recipe.id)} toggleFavorite={() => toggleFavorite(recipe.id)} />}
          />
        )}

        {view === "plan" && hydrated && kitchen.ready && !weekMeals.length && <section className="onboarding-next" aria-label="Get started"><p>Choose tonight’s dinner to get started. Your shopping list builds itself.</p><button className="text-button" onClick={() => navigate("settings")}>Review preferences</button><button className="text-button" onClick={() => navigate("pantry")}>Add pantry ingredients</button></section>}
        {view === "plan" && reviewFill?.week === week && <FillEmptyDaysDialog {...reviewFill}
          apply={reviewed.submitReviewedDinners} close={closeReview} />}
        {view === "plan" && (
          <div className="plan-workspace">
            {!kitchen.ready && <p role="status">Loading your kitchen for Plan chat…</p>}
            {hydrated && kitchen.ready && <PlanChat key={storageKey(week)} week={week} revision={kitchen.getRevision()}
              retryKitchen={["offline", "error"].includes(kitchen.saveState) ? kitchen.retrySave : undefined}
              ready={reviewed.ready} provider={settings.provider}
              model={settings.provider === "ollama" ? settings.ollamaModel : settings.openaiModel} refreshKitchen={kitchen.refreshSavedKitchen}
              openView={destination => {
                if (destination === "plan") setFocusDate(week);
                else if (destination === "shopping") openShopping();
                else navigate(destination);
              }} />}
            <div className="plan-week">
              <DurablePlanView kitchen={kitchen}
                focusDate={focusDate}
                clearFocusDate={() => setFocusDate(null)}
                catalogState={catalogState}
                retryCatalog={() => void loadPlanningCatalog()}
                planningNotice={planningNotice}
                planningReasons={reviewed.planningReasons}
                week={week}
                today={hydrated ? today : undefined}
                setWeek={(value) => { setWeek(value); setPlanningNotice(""); reviewed.clearReasons(); setReviewDate(null); }}
                meals={kitchen.state.meals}
                command={kitchen.command}
                removeMeals={removeMeals}
                chooseMeal={chooseMeal}
                chooseDay={chooseDay}
                cookMeal={cookMeal}
                reviewDate={reviewDate}
                setReviewDate={setReviewDate}
                generatePlan={reviewed.generatePlan}
                fillReady={reviewed.ready}
                preferReviewedMains={reviewed.preferReviewedMains}
                setPreferReviewedMains={reviewed.setPreferReviewedMains}
                openMeal={date => openMealRecipe(kitchen.state.meals[date])}
                markCooked={date => workspace.beginCompletion(kitchen.state.meals[date])}
                undoCooked={undoCooked}
                goShopping={() => openShopping()}
                shoppingCount={shoppingCount}
              />
            </div>
          </div>
        )}

        {view === "shop" && (
          <DurableShoppingView
            items={purchases.visibleShoppingItems} today={today}
            identifyBatch={identifyChickpeaBatch}
            dinnerHeadingRef={shoppingDinnerHeading}
            dinnerContext={shoppingMeal && shoppingDinner ? {
              date: shoppingMeal.date, title: shoppingMeal.title, scope: shoppingDinner.scope,
              setScope: purchases.setScope, backToDinner: () => showDinner(shoppingMeal.date),
              backToReceipt: receiptOrigin ? () => showDinner(receiptOrigin.date) : undefined,
            } : undefined}
            checked={kitchen.state.shoppingChecked}
            cycles={kitchen.state.shoppingCycles} purchases={kitchen.state.shoppingPurchases}
            pendingPurchases={kitchen.pendingPurchases}
            command={kitchen.command}
            hasPlan={weekMeals.length > 0}
            week={week}
            confirmedPurchase={purchases.confirmedPurchase}
            purchaseAction={reviewCount ? <>
              <button className="primary-button" aria-describedby="purchase-review-count" onClick={purchases.beginPreview}>Add bought items to pantry</button>
              <small id="purchase-review-count">{reviewCount} bought {reviewCount === 1 ? "item" : "items"} to review</small>
            </> : undefined}
            purchaseHistory={<PurchaseHistory state={kitchen.state} purchases={purchases.weekPurchases} command={kitchen.command} />}
            goPlan={() => setView("plan")}
            meals={kitchen.state.meals} review={shoppingReview} setReview={setShoppingReview}
          />
        )}

        {view === "settings" && (
          <SettingsView
            profile={profile}
            setProfile={setProfile}
            settings={settings}
            setSettings={changeProviderSettings}
            connectionStatus={connectionStatus}
            connectionDetails={connectionDetails}
            testConnection={() => void testConnection()}
            revision={kitchen.getRevision()}
            restoreBackup={kitchen.restoreBackup}
            canRestore={kitchen.ready && !kitchen.busy && (!hosted || kitchen.saveState === "saved")}
            currentKitchen={kitchen.state}
            sources={[...new Map(catalogRecipes.map((recipe) => [recipe.source.name, recipe.source])).values()]}
          />
        )}
        {pantryAdd.error && view !== "pantry" && view !== "chef" && <p role="alert">{pantryAdd.error}</p>}
        {(view !== "pantry" || pantryAddition.reviewed) && visibleAddedIds.length > 0 && <div className="inline-confirm" role="status">
          <span>Added {visibleAddedIds.length} pantry {pantryAddition.reviewed ? "batches" : "ingredients"}.</span>
          <button className="text-button" onClick={() => {
            if (pantryAddition.reviewed) reviewPantry("all", visibleAddedIds[0]);
            else { setPantryFocusId(null); navigate("pantry"); }
          }}>{pantryAddition.reviewed ? "View added batches" : "View pantry"}</button>
          <button className="text-button" onClick={pantryAdd.dismiss}>Dismiss</button>
        </div>}

        {undoNotice && !hasRemovals && <p role="status">{undoNotice}</p>}
        </fieldset>
      </main>

      <nav ref={mobileNavRef} className="mobile-nav" aria-label="Main navigation">
        {navigationButtons}
      </nav>

      {pantryAdd.previewRows && <PantryImportPreview
        rows={pantryAdd.previewRows} pantry={kitchen.state.pantry} change={pantryAdd.changePreview}
        submitError={pantryAdd.error} close={closePantryPreview} disabled={pantryAdd.disabled}
        editExisting={id => { closePantryPreview(); reviewPantry("all", id); }}
        confirm={pantryAdd.confirmPreview}
      />}
      {purchaseItems && <PurchasePreview items={purchaseItems} state={kitchen.state} week={week} today={today} close={purchases.closePreview} confirm={purchases.confirmPurchases} />}
      {batchToIdentify && <PantryBatchEditor preview={{ kitchen, week, today }} key={`${batchToIdentify.snapshot.id}/${batchToIdentify.version}`} snapshot={batchToIdentify.snapshot}
        current={kitchen.state.pantry.find(item => item.id === batchToIdentify.snapshot.id)} command={kitchen.command} returnFocus={identifyReturnFocus}
        close={closeBatchIdentification} done={closeBatchIdentification} reload={() => {
          const snapshot = kitchen.state.pantry.find(item => item.id === batchToIdentify.snapshot.id);
          if (snapshot) setBatchToIdentify({ ...batchToIdentify, snapshot: { ...snapshot }, version: batchToIdentify.version + 1 });
        }} />}
      {replacement && <ReplaceDinnerDialog mode="candidate" meals={kitchen.state.meals} {...replacement} />}
      {!cooking && completionReview && <Modal className="kitchen-modal-backdrop" label="Complete dinner" close={workspace.cancelCompletion}>
        <section className="panel kitchen-modal">{completionReview}</section>
      </Modal>}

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
          plannedMeal={drawerMeal}
          viewDinner={view === "plan" && drawerMeal?.status === "planned" ? () => {
            setRecipeDrawer(null);
            showDinner(drawerMeal.date, "plan");
          } : undefined}
          pantry={eligibleStock}
          metric={metric}
          setMetric={setMetric}
          chefResult={chefResult}
          eligibility={eligibilityFor(selectedRecipe)}
          metadata={metadataForRecipe(selectedRecipe)}
          close={closeRecipe}
          askAboutRecipe={() => focusChefRecipe(selectedRecipe, drawerMeal?.date)}
          addToPlan={() => addRecipeToPlan(selectedRecipe)}
          addLabel={drawerInstant && drawerInstant.date !== today ? `Choose for ${dateLabel(drawerInstant.date, { weekday: "long" })}` : addDinnerLabel}
          selectionError={drawerUnavailable ? "This choice is no longer available. Review the refreshed dinner choices." : selectionNotice}
          selectionUnavailable={drawerUnavailable}
          start={(steps, method) => void workspace.startCooking(selectedRecipe, steps, method)}
        />
      )}

      {discardReview && <DiscardCookingDialog
        session={discardReview.session}
        close={discardReview.close}
        confirm={async () => {
          if (await discardReview.confirm()) requestAnimationFrame(() => viewHeading.current?.focus());
        }}
      />}
      {cookingConflict && <Modal className="kitchen-modal-backdrop" label="Cooking progress changed" close={cookingConflict.close}>
        <section className="panel kitchen-modal">
          <h2>Keep your unsaved cooking progress?</h2>
          <p>This tab has progress that could not be saved. Another tab saved a different session. Choose which progress to keep.</p>
          <div className="modal-actions">
            <button className="secondary-button" disabled={cookingConflict.resolving} onClick={cookingConflict.acceptSavedSession}>Use saved session</button>
            <button className="primary-button" disabled={cookingConflict.resolving} onClick={cookingConflict.keepLocalProgress}>Keep this tab’s progress</button>
          </div>
        </section>
      </Modal>}
      {pendingCookingStart && <Modal className="kitchen-modal-backdrop" label="Replace cooking session" close={cancelStart}><section className="panel kitchen-modal"><h2>Keep your current cooking session?</h2><p>{cookingSession?.recipe.title} has saved progress{cookingSession && cookingHasRunningTimer(cookingSession) ? " and running timers" : ""}. Starting {pendingCookingStart.recipe.title} will replace that progress and all timers.</p><div className="modal-actions"><button className="secondary-button" onClick={cancelStart}>Keep current session</button><button className="primary-button" onClick={workspace.replaceSession}>Replace cooking session</button></div></section></Modal>}
    </div>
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
