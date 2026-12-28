import { withGatewayTrace } from "@/app/lib/service-observability";
import { handleKitchenCommandRequest } from "@/app/lib/kitchen-command-http";
import { callKitchen } from "@/app/lib/kitchen-client";
import { parsePlanChatApply } from "@/app/lib/plan-chat-validation";

export const dynamic = "force-dynamic";
export const POST = withGatewayTrace("kitchen.command", (request: Request) =>
  handleKitchenCommandRequest(request, (input, context) => callKitchen("/plan/apply", parsePlanChatApply(input), context, request.signal), 65_536));
