import { withGatewayTrace } from "@/app/lib/service-observability";
import { handleKitchenCommandRequest } from "@/app/lib/kitchen-command-http";
import { callKitchen } from "@/app/lib/kitchen-client";
import { parseKitchenCommand } from "@/app/lib/kitchen-command-validation";

export const dynamic = "force-dynamic";
export const POST = withGatewayTrace("kitchen.command", (request: Request) =>
  handleKitchenCommandRequest(request, (input, context) => callKitchen("/command", parseKitchenCommand(input), context, request.signal)));
