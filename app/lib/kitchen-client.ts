import { catalogReadScope } from "./catalog-read-service";
import { readChefBody } from "./chef-protocol";
import { HouseholdAuthError, initializeHouseholdRuntime, localHousehold, type HouseholdContext } from "./household";
import { KitchenCommandReuseError, KitchenConflictError, KitchenReviewStaleError } from "./kitchen-errors";
import { MAX_KITCHEN_BODY_BYTES, KitchenValidationError } from "./kitchen-validation";
import type { KitchenDocument } from "./kitchen-types";
import { cancelProviderBody } from "./provider-response";
import { compatibleServiceResponse, serviceRequestHeaders } from "./service-observability";

export type KitchenPath = "/read" | "/save" | "/command" | "/fill/preview" | "/fill/apply"
  | "/recipe-update/preview" | "/recipe-update/apply"
  | "/plan/context" | "/plan/review" | "/plan/confirm" | "/plan/apply";

/** Browser-supplied headers never become the private request's authority. */
export async function callKitchen<T>(path: KitchenPath, input: unknown, household: HouseholdContext, signal?: AbortSignal): Promise<T> {
  await initializeHouseholdRuntime();
  const { KITCHEN } = (await import("cloudflare:workers")).env as unknown as { KITCHEN?: Fetcher };
  if (!KITCHEN) throw new Error("Kitchen service binding unavailable.");
  const response = await KITCHEN.fetch(`https://kitchen.internal${path}`, {
    method: "POST", headers: { "content-type": "application/json", ...serviceRequestHeaders() },
    body: JSON.stringify({ version: 1, scope: catalogReadScope(), household, input }), signal,
  });
  if (!compatibleServiceResponse(response)) {
    cancelProviderBody(response);
    throw new Error("Kitchen service protocol mismatch.");
  }
  const result = JSON.parse(await readChefBody({ headers: response.headers, body: response.body,
    signal: signal ?? new AbortController().signal }, MAX_KITCHEN_BODY_BYTES * 2 + 100_000));
  if (response.ok) return result as T;
  const code = result?.error?.code, message = result?.error?.message;
  if (code === "REVISION_CONFLICT" && result.current) throw new KitchenConflictError(result.current);
  if (code === "COMMAND_ID_REUSED") throw new KitchenCommandReuseError();
  if (code === "REVIEW_STALE") throw new KitchenReviewStaleError();
  if (code === "INVALID_KITCHEN" || code === "INVALID_COMMAND") throw new KitchenValidationError(message);
  if ((response.status === 401 || response.status === 403) && typeof code === "string" && typeof message === "string")
    throw new HouseholdAuthError(code, message, response.status);
  throw new Error("Kitchen temporarily unavailable.");
}

export function readPrivateKitchen(context: HouseholdContext = localHousehold(), signal?: AbortSignal) {
  return callKitchen<KitchenDocument>("/read", null, context, signal);
}
