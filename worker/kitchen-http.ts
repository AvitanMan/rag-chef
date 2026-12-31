import { compatibleCatalogScope } from "../app/lib/catalog-read-service";
import { readChefBody } from "../app/lib/chef-protocol";
import { ChefServiceError } from "../app/lib/chef-errors";
import { applyFillEmptyDays, previewFillEmptyDays } from "../app/lib/fill-empty-days-service";
import { configureHouseholdRuntime, hostedMode, householdError, HouseholdAuthError, isPrivateHousehold,
  validateHouseholdContext, type HouseholdContext } from "../app/lib/household";
import { KitchenConflictError, KitchenCommandReuseError, KitchenReviewStaleError } from "../app/lib/kitchen-errors";
import { parseFillEmptyDaysApply, parseFillEmptyDaysPreview, parseKitchenCommand, parseRecipeUpdateApply,
  parseRecipeUpdatePreview, KitchenCommandValidationError } from "../app/lib/kitchen-command-validation";
import { kitchenService } from "../app/lib/kitchen-service";
import { KitchenValidationError, MAX_KITCHEN_BODY_BYTES, validateKitchenWrite } from "../app/lib/kitchen-validation";
import { handleKitchenPlanRequest } from "../app/lib/plan-chat-kitchen";
import { applyRecipeUpdate, previewRecipeUpdate } from "../app/lib/recipe-update-service";
import { requestedControlsSupported, withInternalTrace } from "../app/lib/service-observability";
import { serviceReadiness } from "../app/lib/service-readiness";
import type { KitchenPath } from "../app/lib/kitchen-client";

const limits: Record<KitchenPath, number> = {
  "/read": 4096, "/save": MAX_KITCHEN_BODY_BYTES, "/command": MAX_KITCHEN_BODY_BYTES,
  "/fill/preview": 4096, "/fill/apply": 4096, "/plan/context": 65_536,
  "/recipe-update/preview": 4096, "/recipe-update/apply": 4096,
  "/plan/review": 131_072, "/plan/confirm": 4096, "/plan/apply": 65_536,
};

function execute(path: KitchenPath, input: unknown, household: HouseholdContext) {
  switch (path) {
    case "/read": return kitchenService.read(household);
    case "/save": {
      const { revision, state } = validateKitchenWrite(input);
      return kitchenService.save(revision, state, household);
    }
    case "/command": return kitchenService.execute(parseKitchenCommand(input), household);
    case "/fill/preview": return previewFillEmptyDays(parseFillEmptyDaysPreview(input), household);
    case "/fill/apply": return applyFillEmptyDays(parseFillEmptyDaysApply(input), household);
    case "/recipe-update/preview": return previewRecipeUpdate(parseRecipeUpdatePreview(input), household);
    case "/recipe-update/apply": return applyRecipeUpdate(parseRecipeUpdateApply(input), household);
    default: return handleKitchenPlanRequest(path, input, household);
  }
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
function kitchenError(error: unknown) {
  if (error instanceof HouseholdAuthError) return householdError(error);
  if (error instanceof KitchenConflictError) return json({ error: { code: "REVISION_CONFLICT", message: error.message }, current: error.current }, 409);
  if (error instanceof KitchenCommandReuseError) return json({ error: { code: "COMMAND_ID_REUSED", message: error.message } }, 409);
  if (error instanceof KitchenReviewStaleError) return json({ error: { code: "REVIEW_STALE", message: error.message } }, 409);
  if (error instanceof KitchenCommandValidationError || error instanceof KitchenValidationError) return json({ error: { code: "INVALID_COMMAND", message: error.message } }, 400);
  if (error instanceof ChefServiceError) return json({ error: { code: error.code, message: error.message } }, error.status);
  return json({ error: { code: "KITCHEN_UNAVAILABLE", message: "The saved kitchen is temporarily unavailable." } }, 503);
}

export async function handleKitchenRequest(request: Request, env: object, readOnly = false): Promise<Response> {
  configureHouseholdRuntime(env);
  const path = new URL(request.url).pathname;
  const operation = path === "/ready" ? "services.ready" : ["/save", "/command", "/fill/apply", "/recipe-update/apply", "/plan/apply"].includes(path) ? "kitchen.command" : "kitchen.read";
  return withInternalTrace("kitchen", operation, request, async () => {
    if (!requestedControlsSupported(request)) return json({ error: { code: "service_version_mismatch", message: "Unsupported service controls." } }, 503);
    if (request.method === "GET" && path === "/ready") return serviceReadiness("kitchen", env);
    if (request.method !== "POST" || !Object.hasOwn(limits, path) || (readOnly && path !== "/read")) return new Response("Not found", { status: 404 });
    const endpoint = path as KitchenPath;
    try {
      // Envelope adds authenticated session identifiers to the public document.
      const body = await readChefBody(request, limits[endpoint] + 100_000);
      let envelope;
      try { envelope = JSON.parse(body); } catch { throw new KitchenCommandValidationError("Invalid private kitchen JSON."); }
      if (envelope?.version !== 1 || !Object.hasOwn(envelope, "input") || !isPrivateHousehold(envelope.household, hostedMode()))
        throw new KitchenCommandValidationError("Invalid private kitchen request.");
      if (!compatibleCatalogScope(envelope.scope)) return json({ error: { code: "service_configuration_mismatch", message: "Kitchen and the application must use matching source settings." } }, 503);
      if (new TextEncoder().encode(JSON.stringify(envelope.input)).byteLength > limits[endpoint]) {
        return json({ error: { code: "COMMAND_TOO_LARGE", message: "Kitchen request exceeds the size limit." } }, 413);
      }
      const household = await validateHouseholdContext(envelope.household);
      const result = await execute(endpoint, envelope.input, household);
      if (household.mode === "hosted") await validateHouseholdContext(household);
      return json(result);
    } catch (error) { return kitchenError(error); }
  });
}
