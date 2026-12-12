// Standard USD rates verified against provider documentation on 2026-12-12.
// Usage includes reasoning output, cache writes/reads, and search content input.
export function priceMeasuredCall(call) {
  if (call.phase === "token-count") return { usd: 0, uncertainUpperUsd: 0 };
  if (!call.usage)
    return {
      usd: 0,
      uncertainUpperUsd: call.provider === "jev" ? 0.002688 : 0.25,
    };
  const input = call.usage.input_tokens;
  const output = call.usage.output_tokens || 0;
  if (
    !Number.isSafeInteger(input) ||
    input < 0 ||
    !Number.isSafeInteger(output) ||
    output < 0
  )
    throw Error("Invalid provider usage.");
  if (call.provider === "jev")
    return { usd: (input * 0.042) / 1e6, uncertainUpperUsd: 0 };
  const rates = call.model.startsWith("gpt-6.1-sol")
    ? [2, 10, 0.1]
    : call.model.startsWith("gpt-6-luna")
      ? [0.1, 0.5, 0.01]
      : null;
  if (!rates) throw Error("Unverified model rate: " + call.model);
  const details = call.usage.input_tokens_details || {};
  const read = details.cached_tokens || 0;
  const write = details.cache_write_tokens || 0;
  const write12h = details.cache_write_tokens_details?.ttl_12h_tokens || 0;
  const write30m = write - write12h;
  if (
    [read, write, write12h, write30m].some(
      (n) => !Number.isSafeInteger(n) || n < 0,
    ) ||
    read + write > input
  )
    throw Error("Invalid provider cache usage.");
  return {
    usd:
      ((input - read - write) * rates[0] +
        read * rates[2] +
        write30m * rates[0] * 1.25 +
        write12h * rates[0] * 2.5 +
        output * rates[1]) /
        1e6 +
      (call.searches || 0) * 0.01,
    uncertainUpperUsd: 0,
  };
}
