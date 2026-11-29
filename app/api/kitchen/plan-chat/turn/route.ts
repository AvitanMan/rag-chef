import { withGatewayTrace } from "@/app/lib/service-observability";
import { handleKitchenCommandRequest } from "@/app/lib/kitchen-command-http";
import { planChatTurn } from "@/app/lib/plan-chat-service";
import { parsePlanChatTurn } from "@/app/lib/plan-chat-validation";

export const dynamic = "force-dynamic";
export const POST = withGatewayTrace("kitchen.read", (request: Request) =>
  handleKitchenCommandRequest(request, (input, context) => planChatTurn(parsePlanChatTurn(input), context, request.signal), 65_536));
