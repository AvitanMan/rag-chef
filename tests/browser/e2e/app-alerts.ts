import type { Page } from "@playwright/test";

// Restore errors are siblings of the preview, which is absent for invalid files.
export function kitchenBackup(page: Page) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: "Kitchen backup", exact: true }) });
}

// Results and service errors render outside the Ask Chef composer.
export function chefRetryAlert(page: Page, action: "Retry recipes" | "Retry dinner estimates" | "Retry Chef") {
  return page.getByRole("main").getByRole("alert").filter({ has: page.getByRole("button", { name: action, exact: true }) });
}

export function planChatAlert(page: Page) {
  return page.getByRole("region", { name: "Plan chat", exact: true }).getByRole("alert");
}
