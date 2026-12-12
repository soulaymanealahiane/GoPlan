import assert from "node:assert/strict";
import { priceMeasuredCall } from "../scripts/summarize-cost-measurement.mjs";
const sample = {
  provider: "openai",
  phase: "generation",
  model: "gpt-6.1-sol",
  searches: 2,
  usage: {
    input_tokens: 10000,
    output_tokens: 2000,
    input_tokens_details: {
      cached_tokens: 2000,
      cache_write_tokens: 4000,
      cache_write_tokens_details: {
        ttl_12h_tokens: 1000,
        ttl_30m_tokens: 3000,
      },
    },
  },
};
// 4k ordinary + 2k cached + 3k 30m write + 1k 12h write, plus
// output (already includes reasoning) and two search fees.
assert.equal(
  priceMeasuredCall(sample).usd,
  (4000 * 2 + 2000 * 0.1 + 3000 * 2.5 + 1000 * 5 + 2000 * 10) / 1e6 + 0.02,
);
assert.equal(priceMeasuredCall({ phase: "token-count" }).usd, 0);
assert.equal(
  priceMeasuredCall({
    provider: "jev",
    usage: { input_tokens: 10000, output_tokens: 1000 },
  }).usd,
  0.00042,
);
assert.equal(
  priceMeasuredCall({ provider: "jev" }).uncertainUpperUsd,
  0.002688,
);
assert.throws(() => priceMeasuredCall({ ...sample, model: "unknown" }));
console.log(
  "Measured pricing includes cache reads/writes, reasoning, tools, free token counts, and unsettled transports.",
);
