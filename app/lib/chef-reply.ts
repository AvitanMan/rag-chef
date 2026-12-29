import { ChefServiceError } from "./chef-errors";
import type { ChefResponse } from "./chef-request";
import { cancelProviderBody } from "./provider-response";

export const CHEF_STREAM_TYPE = "application/x-ndjson";
export const MAX_CHEF_REQUEST_BYTES = 1_500_000;

export async function readChefBody(request: Pick<Request, "headers" | "signal" | "body">, maximum = MAX_CHEF_REQUEST_BYTES, onFirstLine?: (line: string) => void): Promise<string> {
  const tooLarge = () => new ChefServiceError(413, "request_too_large", "Request body is too large.");
  if (Number(request.headers.get("content-length")) > maximum) { cancelProviderBody(request); throw tooLarge(); }
  if (request.signal.aborted) cancelProviderBody(request);
  request.signal.throwIfAborted();
  const reader = request.body?.getReader();
  if (!reader) return "";
  const cancel = () => { void reader.cancel(request.signal.reason).catch(() => {}); };
  request.signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", bytes = 0;
  try {
    while (true) {
      request.signal.throwIfAborted();
      const chunk = await reader.read();
      request.signal.throwIfAborted();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maximum) throw tooLarge();
      text += decoder.decode(chunk.value, { stream: true });
      if (onFirstLine) {
        const end = text.indexOf("\n");
        if (end !== -1) {
          onFirstLine(text.slice(0, end));
          text = text.slice(end + 1);
          onFirstLine = undefined;
        }
      }
    }
    return text + decoder.decode();
  } catch (error) {
    // Invalid UTF-8 and size errors can arrive before the producer closes.
    // Cancel every rejected stream, without waiting for its cleanup promise.
    void reader.cancel(error).catch(() => {});
    throw error;
  } finally { request.signal.removeEventListener("abort", cancel); reader.releaseLock(); }
}

/** The checked answer stands on its own. Never apply a partial or malformed tip. */
export async function readChefStream(
  response: Response, signal: AbortSignal, publish: (answer: ChefResponse) => void,
): Promise<{ cookingTip?: string }> {
  let received = false;
  try {
    const tail = await readChefBody({ headers: response.headers, body: response.body, signal }, 10_000_000, line => {
      const answer = JSON.parse(line);
      if (!answer || typeof answer.answer !== "string" || !answer.answer.trim() || !Array.isArray(answer.sourceFacts) || "cookingTip" in answer) {
        throw new Error("Invalid Chef answer");
      }
      publish(answer);
      received = true;
    });
    if (!received) throw new Error("Missing Chef answer");
    if (!tail || tail.indexOf("\n") !== tail.length - 1) return {};
    const tip = JSON.parse(tail);
    if (!tip || Object.keys(tip).length !== 1 || typeof tip.cookingTip !== "string" || !tip.cookingTip.trim() || tip.cookingTip.length > 200) return {};
    return { cookingTip: tip.cookingTip };
  } catch (error) {
    if (!received) throw error;
    return {};
  }
}
