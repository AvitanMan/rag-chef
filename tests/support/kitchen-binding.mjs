/** Exercise the private transport and scope checks with the test's own D1. */
export async function attachKitchenBinding(sources, env, { bindings = () => env, readOnly = false } = {}) {
  const { handleKitchenRequest } = await sources.import("worker/kitchen-http.ts");
  env.KITCHEN = { fetch: (url, init) => handleKitchenRequest(new Request(url, init), bindings(), readOnly) };
}
