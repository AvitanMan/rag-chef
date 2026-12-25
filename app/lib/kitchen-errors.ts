import type { KitchenDocument } from "./kitchen-types";

export class KitchenConflictError extends Error {
  constructor(public readonly current: KitchenDocument) {
    super("The kitchen changed in another tab. Reload the latest saved kitchen.");
    this.name = "KitchenConflictError";
  }
}

export class KitchenCommandReuseError extends Error {
  readonly status = 409;
  readonly code = "COMMAND_ID_REUSED";
  constructor() {
    super("This command ID was already used for a different request. Refresh before continuing.");
    this.name = "KitchenCommandReuseError";
  }
}

export class KitchenReviewStaleError extends Error {
  constructor() {
    super("This dinner plan has changed. Review a fresh plan before applying it.");
    this.name = "KitchenReviewStaleError";
  }
}
