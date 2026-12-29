import { createChefService, type ChefService } from "../app/lib/chef-service";
import { createChefModelTransport } from "../app/lib/chef-provider";
import { interpretChefPlanIntent, parseChefPlanIntent } from "../app/lib/chef-plan-intent";
import type { ChefOperation } from "../app/lib/chef-protocol";
import { checkChefHealth } from "../app/lib/chef-health";
import { parseChefRequest } from "../app/lib/chef-schema";
import { readPrivateKitchen } from "../app/lib/kitchen-client";
import { catalogReadService } from "../app/lib/catalog-read-service";
import { configureHouseholdRuntime, validateHouseholdContext } from "../app/lib/household";
import { chefErrorResponse, chefOperationTimeoutMs, readChefEnvelope } from "../app/lib/chef-protocol";
import { authorizeChefUsage } from "../app/lib/runtime-admission";
import { createRuntimeModelAdmission } from "../app/lib/runtime-model-admission";
import { recordServiceEvent, requestedControlsSupported, withInternalTrace } from "../app/lib/service-observability";
import { serviceReadiness } from "../app/lib/service-readiness";

export interface ChefWorkerDependencies {
  chef?: ChefService;
  health?: typeof checkChefHealth;
  planIntent?: typeof interpretChefPlanIntent;
  validateContext?: typeof validateHouseholdContext;
  operationTimeoutMs?: (operation: ChefOperation) => number;
  authorizeUsage?: typeof authorizeChefUsage;
}

/** The private Chef service has read-only access to the kitchen. */
export function createChefWorker(dependencies: ChefWorkerDependencies = {}) {
  const models = createChefModelTransport({ admission: createRuntimeModelAdmission() });
  const chef = dependencies.chef ?? createChefService({
    kitchen: { read: readPrivateKitchen }, catalog: catalogReadService, models,
  });
  const health = dependencies.health ?? checkChefHealth;
  const validateContext = dependencies.validateContext ?? validateHouseholdContext;
  return {
    async fetch(request: Request, env: object): Promise<Response> {
      configureHouseholdRuntime(env);
      const path = new URL(request.url).pathname;
      return withInternalTrace("chef", path === "/health" ? "chef.health" : path === "/ready" ? "services.ready" : "chef.answer", request, async () => {
        if (!requestedControlsSupported(request)) return Response.json({ error: { code: "service_version_mismatch", message: "Unsupported service controls." } }, { status: 503 });
        if (request.method === "GET" && path === "/ready") return serviceReadiness("chef", env);
        if (request.method !== "POST" || !["/answer", "/health", "/plan-intent"].includes(path)) return new Response("Not found", { status: 404 });
        const operation = path === "/health" ? "health" : path === "/plan-intent" ? "plan-intent" : "answer";
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout((dependencies.operationTimeoutMs ?? chefOperationTimeoutMs)(operation))]);
        try {
          signal.throwIfAborted();
          const envelope = await readChefEnvelope(new Request(request, { signal }));
          const household = await validateContext(envelope.household);
          let result: { status: number; body: unknown };
          try {
            signal.throwIfAborted();
            const authorize = dependencies.authorizeUsage ?? authorizeChefUsage;
            if (operation === "health") {
              result = await health(envelope.query!, { household, signal });
            } else if (operation === "plan-intent") {
              const input = parseChefPlanIntent(envelope.input);
              await authorize(household);
              result = { status: 200, body: await (dependencies.planIntent ?? interpretChefPlanIntent)(input, models, signal) };
            } else {
              const input = parseChefRequest(envelope.input);
              await authorize(household);
              result = { status: 200, body: await chef.answer(input, { household, signal }) };
            }
          } finally {
            // A valid initial session cannot authorize output after revocation,
            // including deterministic answers with no ranked recipe candidates.
            await validateContext(household);
          }
          signal.throwIfAborted();
          if (operation === "answer" && result.body && typeof result.body === "object" && "timings" in result.body
            && result.body.timings && typeof result.body.timings === "object") {
            const timings = result.body.timings as Record<string, number>;
            recordServiceEvent({ operation: "chef.stages", status: result.status, durationMs: timings.totalMs, timings });
          }
          return Response.json(result.body, { status: result.status, headers: { "Cache-Control": "no-store" } });
        } catch (error) { return chefErrorResponse(error, signal); }
      });
    },
  };
}

const chefWorker = createChefWorker();
export default chefWorker;
