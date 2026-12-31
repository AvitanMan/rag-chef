import { withGatewayTrace } from "@/app/lib/service-observability";
import { handleKitchenCommandRequest } from "@/app/lib/kitchen-command-http";
import { parseRecipeUpdatePreview } from "@/app/lib/kitchen-command-validation";
import { callKitchen } from "@/app/lib/kitchen-client";

export const dynamic = "force-dynamic";
export const POST = withGatewayTrace("kitchen.read", (request: Request) =>
  handleKitchenCommandRequest(request, (input, context) => callKitchen("/recipe-update/preview", parseRecipeUpdatePreview(input), context, request.signal), 4096));
