import { createHmac } from "node:crypto";
import { expect, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import type { KitchenDocument, KitchenState } from "../../../app/lib/kitchen-types";
import { openPantryManagement } from "./pantry-helpers";

export const baseURL = process.env.RAG_CHEF_TEST_BASE_URL!;
const secret = process.env.RAG_CHEF_TEST_AUTH_SECRET!;
export const headers = { origin: baseURL };
export const emptyState = (): KitchenState => ({ schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: true });

export async function login(context: BrowserContext, user: string) {
  const token = `token-${user}`, signature = createHmac("sha256", secret).update(token).digest("base64");
  await context.clearCookies();
  await context.addCookies([{ name: "better-auth.session_token", value: encodeURIComponent(`${token}.${signature}`), url: baseURL, httpOnly: true, sameSite: "Lax" }]);
}
export async function document(request: APIRequestContext): Promise<KitchenDocument> {
  const response = await request.get("/api/kitchen");
  expect(response.status()).toBe(200);
  return response.json();
}
export async function createKitchen(context: BrowserContext, user: string) {
  await login(context, user);
  const response = await context.request.post("/api/household", { headers, data: { name: user, timezone: "UTC" } });
  expect(response.status()).toBe(201);
  const session = await (await context.request.get("/api/session")).json();
  return { session, headers: { ...headers, "x-rag-chef-actor": user, "x-rag-chef-household": session.household.id } };
}
export async function joinKitchen(owner: BrowserContext, member: BrowserContext, user: string) {
  await login(member, user);
  const response = await owner.request.post("/api/household/invitations", { headers, data: { email: `${user}@example.test` } });
  expect(response.status()).toBe(201);
  const invitation = await response.json();
  expect((await member.request.post("/api/household/invitations/accept", { headers, data: { invitationId: invitation.invitation.id } })).status()).toBe(200);
  const session = await (await member.request.get("/api/session")).json();
  return { ...headers, "x-rag-chef-actor": user, "x-rag-chef-household": session.household.id };
}
export async function save(request: APIRequestContext, identity: Record<string, string>, state: KitchenState) {
  const current = await document(request);
  const response = await request.put("/api/kitchen", { headers: identity, data: { revision: current.revision, state } });
  expect(response.status()).toBe(200);
  return response.json() as Promise<KitchenDocument>;
}
export async function navigate(page: Page, name: string) {
  await page.locator(".side-nav, .mobile-nav").getByRole("button", { name: new RegExp(name) }).filter({ visible: true }).first().click();
}
export async function pantry(page: Page) {
  await page.goto("/");
  await navigate(page, "Pantry");
  await expect(page.getByRole("heading", { name: "Your pantry", exact: true })).toBeVisible();
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  await openPantryManagement(page);
}
