import { WorkerEntrypoint } from "cloudflare:workers";
import { handleKitchenRequest } from "./kitchen-http";

/** Chef receives this named binding, which only serves reads. */
export class KitchenReader extends WorkerEntrypoint {
  fetch(request: Request) { return handleKitchenRequest(request, this.env, true); }
}

const kitchenWorker = { fetch(request: Request, env: object) { return handleKitchenRequest(request, env); } };
export default kitchenWorker;
