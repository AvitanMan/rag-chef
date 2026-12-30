# How long does Chef spend rechecking a selected recipe?

For a cooking question with exactly one matching selected recipe, Chef now
requests that record for the final check. At 500 recipes the final read took
2 ms at p95 in both confirmation pairs, down from 16 ms. The browser saw
smaller improvements. At 20 recipes the visible timings were mixed.

## Paired comparisons

The table gives p50 / p95 in milliseconds for the full and selected reads.
Each row covers 20 measured questions after one successful warm-up. The
first pair ran full then selected at each size. The second reversed the
order. Each pair measured 20 recipes before 500.

| Pair | Recipes | Final lookup | Visible answer | Initial search | Final read | Final JSON bytes |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| 1 | 20 | Full | 31.6 / 32.4 | 2 / 2 | 1 / 2 | 18,031 |
| 1 | 20 | Selected | 31.8 / 32.7 | 2 / 3 | 1 / 2 | 900 |
| 1 | 500 | Full | 48.1 / 48.8 | 16 / 17 | 15 / 16 | 454,303 |
| 1 | 500 | Selected | 31.8 / 44.7 | 16 / 18 | 2 / 2 | 900 |
| 2 | 20 | Selected | 31.7 / 32.4 | 2 / 2 | 1 / 1 | 900 |
| 2 | 20 | Full | 31.7 / 32.9 | 2 / 2 | 2 / 2 | 18,031 |
| 2 | 500 | Selected | 31.7 / 48.4 | 17 / 18 | 2 / 2 | 900 |
| 2 | 500 | Full | 48.3 / 49.1 | 16 / 17 | 15 / 16 | 454,303 |

All 160 measured answers and eight warm-ups gave the correct Cheese Pasta S1
answer and citation without chat or embedding calls. Both builds used the
same browser probe, Node 22.24.0, pnpm 11.25.0 and Chromium 159.0.8154.113.
They included the cooking and dinner changes from #41, #43 and #28. The only
application differences were in Chef's final read, the Catalog Worker and
its recipe query. See the [comparison instructions](evaluation.md#final-catalog-check-for-a-cooking-answer).

Both 500-recipe visible-answer p95 values improved, by 4.1 and 0.7 ms.
Initial search still grows with the catalog and browser frame timing varies.
Two earlier pairs and two repeats under load also lowered the 500-recipe
p95, with more variation. Under load the selected version was slower at 20
recipes in both pairs. The table uses the final two pairs started after the
other browser suites went idle. These small local samples cannot predict a
speedup in a household or a deployed Worker.

## What stays current

The database still evaluates the same ordered window of up to 1,000 approved
recipes within the household's source scope. It filters by ID inside that
window before returning the selected record, its ingredients, instructions
and metadata in one batch. Chef checks content, permissions and the kitchen
revision before replying. A recipe that leaves the window no longer qualifies.
Embedding permission is checked separately when semantic steps are used.

The [integration checks](../tests/integration/source/recipe-import.test.mjs)
change a step, ingredient, review, approval, display or indexing permission,
or kitchen revision after search. Each change blocks the answer. Discovery
continues to use the full list even when only one recipe is eligible.
Follow the [service rollout order](service-rollout.md) so Catalog understands
the optional recipe ID before Chef sends it.

## Original full-read measurements

Times are p50 / p95 in milliseconds. Each row excludes one successful warm-up.
The last column is the median of each request’s final read time divided by its
own visible answer time.

| Run | Recipes | Correct | Visible answer | Initial search | Final read | Final JSON bytes | Read share |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original | 20 | 20/20 | 31.7 / 31.9 | 2 / 2 | 2 / 2 | 18,031 | 6.3% |
| Original | 500 | 20/20 | 47.1 / 50.3 | 17 / 18 | 15 / 16 | 454,303 | 32.3% |
| Repeat | 20 | 20/20 | 31.7 / 32.5 | 2 / 2 | 2 / 2 | 18,031 | 6.3% |
| Repeat | 500 | 20/20 | 47.9 / 48.5 | 17 / 17 | 15 / 16 | 454,303 | 31.4% |

All 80 measured answers and four warm-ups passed. The model stub counted
zero chat and embedding calls during the questions. Every reply said
“Boil for 8 minutes.” The browser checked the Cheese Pasta source link and
expanded the evidence to verify the original direction in step S1,
“Boil pasta for 8 minutes.”

## Measurement

Both original runs used the [same benchmark](https://github.com/AvitanMan/rag-chef/tree/1594074c82a5dbd5cf2d260030ddb0315e0ecc4d)
with application code from `cd616fe`, Node 22.24.0, pnpm 11.25.0 and Chromium
159.0.8154.113. Each run measured 20 then 500 recipes on one device using
disposable local Worker previews and synthetic D1 data. The repeat used an
Apple M5 Pro Mac. To reproduce at the benchmark revision, run these commands
sequentially after installing the locked dependencies.

```sh
node --test tests/unit/catalog-check.test.mjs
node tools/testing/run-isolated.mjs catalog-check 20
node tools/testing/run-isolated.mjs catalog-check 500
```

The browser timer runs from form submission to the first animation frame
after the explanation and link enter the DOM. Content and visibility checks
follow that timestamp. The interval excludes expanding the evidence and
does not measure completed paint. Percentiles use nearest rank, so the
19th of 20 sorted times determines p95.

In the original runs each request ID linked the browser reply to one initial search and a full
`catalog.list(1000)` during [Chef’s final check](../app/lib/chef-service.ts).
The read includes fetching, decoding and parsing the UTF-8 JSON response.
Comparing instructions, recipe hashes, metadata and kitchen revisions takes
additional time. These results cover one deterministic step question on
local Workers. They do not establish deployed or household performance.
