import { CHEF_STREAM_TYPE, chefJson } from "./chef-protocol";

// A request can still finish as ordinary JSON if no optional tip is needed.
// After the first frame, a failed or cancelled review can only end the stream.
export function streamChefAnswer(
  signal: AbortSignal,
  run: (publish: (answer: unknown) => void, signal: AbortSignal) => Promise<{ cookingTip?: string }>,
): Promise<Response> {
  const ready = Promise.withResolvers<Response>();
  const cancellation = new AbortController();
  const active = AbortSignal.any([signal, cancellation.signal]);
  const encoder = new TextEncoder();
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  const publish = (answer: unknown) => {
    active.throwIfAborted();
    if (stream) throw new Error("Duplicate Chef answer");
    const first = encoder.encode(JSON.stringify(answer) + "\n");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        stream = controller;
        controller.enqueue(first);
      },
      cancel(reason) { cancellation.abort(reason); },
    });
    ready.resolve(new Response(body, { headers: { "Content-Type": CHEF_STREAM_TYPE, "Cache-Control": "no-store" } }));
  };
  void run(publish, active).then(result => {
    active.throwIfAborted();
    if (!stream) {
      ready.resolve(chefJson(result));
      return;
    }
    if (result.cookingTip) stream.enqueue(encoder.encode(JSON.stringify({ cookingTip: result.cookingTip }) + "\n"));
    stream.close();
  }).catch(error => {
    if (!stream) ready.reject(error);
    else if (!cancellation.signal.aborted) stream.close();
  });
  return ready.promise;
}
