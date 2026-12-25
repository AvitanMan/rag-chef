import { withGatewayTrace } from "@/app/lib/service-observability";
import { handleKitchenCommandRequest } from "@/app/lib/kitchen-command-http";
import { applyPlanChat } from "@/app/lib/plan-chat-service";
import { parsePlanChatApply } from "@/app/lib/plan-chat-validation";

export const dynamic = "force-dynamic";
export const POST = withGatewayTrace("kitchen.command", (request: Request) =>
  handleKitchenCommandRequest(request, (input, context) => applyPlanChat(parsePlanChatApply(input), context), 65_536));
