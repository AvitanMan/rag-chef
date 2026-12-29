# How long does Chef spend rechecking a selected recipe?

Keep the full read for now. With 500 synthetic recipes the last Catalog read
took 16 ms at p95 in both runs. It accounted for about a third of the wait for
a correct visible answer at that size. The initial search also grew with the catalog.
These measurements show where Chef spends time, but cannot predict how much
a single-record check would save.

## Results on the existing read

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

Both runs used the [same benchmark](https://github.com/AvitanMan/rag-chef/tree/1594074c82a5dbd5cf2d260030ddb0315e0ecc4d)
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

Each request ID links the browser reply to one initial search and a full
`catalog.list(1000)` during [Chef’s final check](../app/lib/chef-service.ts).
The read includes fetching, decoding and parsing the UTF-8 JSON response.
Comparing instructions, recipe hashes, metadata and kitchen revisions takes
additional time. These results cover one deterministic step question on
local Workers. They do not establish deployed or household performance.

## When to narrow the read

Both runs above use the existing implementation. A change needs two paired
comparisons at both sizes. In each pair the single-record version must
lower the 500-recipe visible-answer p95, preserve the answer, source and
model call count, and leave discovery results unchanged. An in-flight
recipe edit, permission withdrawal or kitchen revision change must still
prevent stale advice. Until those checks pass, retain the current read.
