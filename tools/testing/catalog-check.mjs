import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium, devices } from "@playwright/test";

// Instrument only the disposable copy. Fail closed when the read boundary changes.
export async function installProbe(project) {
  const path = join(project, "app/lib/catalog-read-service.ts");
  const source = await readFile(path, "utf8");
  const start = '  const response = await binding.fetch("https://catalog.internal/read", {';
  const end = "  const readResult = async () => JSON.parse(await readProviderText(response, activeSignal));";
  if (source.split(start).length !== 2 || source.split(end).length !== 2) throw new Error("Catalog read boundary changed.");
  await writeFile(path, source.replace(start, "  const started = performance.now();\n" + start).replace(end, `  const readResult = async () => {
    const text = await readProviderText(response, activeSignal);
    const result = JSON.parse(text);
    const durationMs = performance.now() - started;
    if (method === "search" || method === "list") {
      console.info(JSON.stringify({
        event: "catalog-check", requestId: response.headers.get("x-request-id"),
        method, durationMs, bytes: new TextEncoder().encode(text).byteLength,
        count: method === "list" ? result.length : result.catalogCount,
        full: method === "list" && args.length === 1 && args[0] === 1000,
        selected: method === "list" && args.length === 2 && args[0] === 1000
          && JSON.stringify(args[1]) === '${JSON.stringify({ recipeId })}'
          && result.length === 1 && result[0].recipe.id === "${recipeId}",
      }));
    }
    return result;
  };`));
}

const recipeId = "fixture-cheese-pasta";
const sourceUrl = "https://example.invalid/fixtures/" + recipeId;
const answer = "Boil for 8 minutes.";
const direction = "Boil pasta for 8 minutes.";

async function measure(browser, size, sample) {
  const page = await browser.newPage({ ...devices["Desktop Chrome"], serviceWorkers: "block" });
  page.setDefaultTimeout(10000);
  const control = process.env.RAG_CHEF_TEST_MODEL_URL + "/__test/control";
  try {
    await page.goto(process.env.RAG_CHEF_TEST_BASE_URL);
    await page.locator(".side-nav").getByRole("button", { name: /Recipes/ }).click();
    await page.getByLabel("Search recipes").fill("Cheese Pasta");
    await page.getByRole("button", { name: "View Cheese Pasta", exact: true }).click();
    await page.getByRole("button", { name: "Start cooking", exact: true }).click();
    const cooking = page.getByRole("dialog", { name: "Cooking Cheese Pasta", exact: true });
    await cooking.getByText(direction, { exact: true }).waitFor();
    await cooking.getByText("Ask about this step", { exact: true }).click();
    const help = cooking.getByRole("region", { name: "Cooking step help" });
    await help.getByRole("textbox").fill("How long does this step take?");
    const submit = help.getByRole("button", { name: "Ask Chef about step" });
    await submit.waitFor();
    await submit.click({ trial: true });
    const reset = await page.request.post(control, { data: { resetCalls: true } });
    if (!reset.ok() || (await reset.json()).calls?.length !== 0) throw new Error("Model counter unavailable.");
    const isChef = r => r.url().endsWith("/api/chef") && r.method() === "POST";
    sample.requests = 0;
    page.on("request", r => { if (isChef(r)) sample.requests++; });
    await submit.evaluate(button => {
      button.form.addEventListener("submit", () => {
        const start = performance.now();
        const observer = new MutationObserver(() => {
          const reply = document.querySelector(".step-chef-reply");
          if (!reply?.querySelector(".step-explanation") || !reply.querySelector("a")) return;
          observer.disconnect();
          requestAnimationFrame(() => {
            window.replyMs = performance.now() - start;
          });
        });
        observer.observe(button.closest("section"), { childList: true, subtree: true });
      }, { capture: true, once: true });
    });
    const [res] = await Promise.all([
      page.waitForResponse(r => isChef(r.request())),
      submit.click(),
    ]);
    sample.requestId = res.headers()["x-request-id"];
    sample.status = res.status();
    const body = await res.json();
    const context = res.request().postDataJSON().context;
    const reply = help.locator(".step-chef-reply");
    await reply.locator(".step-explanation").waitFor();
    await page.waitForFunction(() => window.replyMs !== undefined);
    const elapsed = await page.evaluate(() => Math.round(window.replyMs * 10) / 10);
    const link = reply.locator("a");
    await reply.getByText("Source for this answer", { exact: true }).click();
    const evidence = reply.locator("blockquote").first();
    const matchesStep = value => value?.recipeId === recipeId && value.stepEvidenceId === "S1";
    if (sample.requests === 1 && res.ok() && matchesStep(context) && matchesStep(body.resolvedContext)
      && body.retrieval.catalogCount === size && body.answerStatus === "answered"
      && body.generation === "catalog_fallback" && body.answer === answer
      && body.sourceFacts.some(f => f.recipeId === recipeId && f.evidenceId === "S1" && f.fact === direction)
      && body.citations.some(c => c.recipeId === recipeId && c.sourceUrl === sourceUrl)
      && await reply.locator(".step-explanation").innerText() === answer
      && await link.isVisible() && await link.getAttribute("href") === sourceUrl
      && await evidence.isVisible() && await evidence.innerText() === direction) {
      sample.replyMs = elapsed;
    }
  } finally {
    try {
      if (sample.requests !== undefined) {
        const tally = await page.request.get(control);
        if (!tally.ok()) throw new Error("Model counter unavailable.");
        const { calls } = await tally.json();
        sample.modelCalls = calls.filter(c => ["/api/chat", "/api/embed"].includes(c.path)).length;
      }
    } finally {
      await page.close();
    }
  }
}

async function run(size, expectedRead) {
  const artifacts = process.env.RAG_CHEF_TEST_ARTIFACTS;
  const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? (existsSync(chrome) ? chrome : undefined);
  const browser = await chromium.launch({ executablePath });
  const version = browser.version();
  const samples = [];
  try {
    for (let i = 0; i <= 20; i++) {
      const sample = { warmup: i === 0 };
      samples.push(sample);
      try { await measure(browser, size, sample); }
      catch (error) { sample.failure = error.name === "TimeoutError" ? "timeout" : "request"; }
    }
  } finally {
    await browser.close();
  }
  const log = await readFile(join(artifacts, "preview.log"), "utf8");
  const reads = log.split("\n").filter(line => line.includes('"event":"catalog-check"'))
    .map(line => JSON.parse(line.slice(line.indexOf('{"event":"catalog-check"'))));
  const report = catalogReport(size, version, samples, reads, expectedRead);
  await writeFile(join(artifacts, "catalog-check.json"), JSON.stringify(report, null, 2) + "\n");
  if (samples.some(s => s.failure)) process.exitCode = 1;
}

// Only a matched pair of reads and one verified, visible reply count as a success.
export function catalogReport(size, version, samples, reads, expectedRead = "full") {
  if (!["full", "selected"].includes(expectedRead)) throw new Error("Unknown expected Catalog read.");
  if (samples.length !== 21 || samples.some((sample, i) => sample.warmup !== (i === 0))) {
    throw new Error("Expected one warm-up followed by 20 attempts.");
  }
  const validTime = value => Number.isFinite(value) && value >= 0;
  for (const sample of samples) {
    const [search, list, ...extra] = reads.filter(r => r.requestId === sample.requestId);
    if (sample.requestId && samples.filter(s => s.requestId === sample.requestId).length === 1
      && search?.method === "search" && list?.method === "list" && !extra.length
      && (expectedRead === "full" ? list.full && !list.selected && list.count === size : list.selected && !list.full && list.count === 1)
      && search.count === size && validTime(search.durationMs) && validTime(list.durationMs)
      && Number.isSafeInteger(list.bytes) && list.bytes > 0) {
      sample.lookupMs = search.durationMs;
      sample.finalReadMs = list.durationMs;
      sample.finalReadBytes = list.bytes;
    } else sample.failure ??= "catalog reads";
    if (sample.requests !== 1 || sample.status !== 200 || !validTime(sample.replyMs)) sample.failure ??= "incorrect reply";
    if (sample.modelCalls !== 0) sample.failure ??= "model calls";
  }
  const measured = samples.slice(1);
  const correct = measured.filter(s => !s.failure);
  const stats = key => {
    const values = correct.map(s => s[key]).sort((a, b) => a - b);
    if (!values.length) return null;
    return { p50: values[Math.ceil(values.length * 0.5) - 1], p95: values[Math.ceil(values.length * 0.95) - 1] };
  };
  return {
    size, expectedRead, node: process.version, chromium: version, failures: measured.length - correct.length,
    modelCalls: measured.every(s => s.modelCalls !== undefined)
      ? measured.reduce((total, s) => total + s.modelCalls, 0) : null,
    replyMs: stats("replyMs"), lookupMs: stats("lookupMs"),
    finalReadMs: stats("finalReadMs"), finalReadBytes: stats("finalReadBytes"), samples,
  };
}

if (process.argv[1] === import.meta.filename) await run(Number(process.argv[2]), process.argv[3]);
