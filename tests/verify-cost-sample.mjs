import assert from "node:assert/strict";
import { costSampleEndpoint } from "../server/cost-sample.mjs";
import { localDatabase } from "../server/local-db.mjs";

const DB = localDatabase(":memory:");
const env = {
  DB,
  GOPLAN_COST_SAMPLE_TOKEN: "test-only-secret",
  GOPLAN_COST_SAMPLE_EXPIRES: new Date(Date.now() + 3600000).toISOString(),
};
const request = (
  body = { fixture: "software", index: 0 },
  token = env.GOPLAN_COST_SAMPLE_TOKEN,
  extraHeaders = {},
) =>
  new Request("https://example.test/api/internal/cost-sample", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
let calls = 0,
  release;
const gate = new Promise((resolve) => {
  release = resolve;
});
const options = {
  adviser: async (_input, _env, fetcher) => {
    calls++;
    await gate;
    await fetcher("https://api.typesafe.ai/v1/systemone", {
      body: JSON.stringify({ model: "jev-1.14.0" }),
    });
    return { kind: "answer", summary: "Synthetic test." };
  },
  fetcher: async () =>
    Response.json({ model: "jev-1.14.0", usage: { input_tokens: 1234 } }),
};
assert.equal(
  (await costSampleEndpoint(request(), { DB }, options)).status,
  404,
);
assert.equal(
  (await costSampleEndpoint(request({}, "incorrect"), env, options)).status,
  404,
);
assert.equal(
  (
    await costSampleEndpoint(
      request(),
      { ...env, GOPLAN_COST_SAMPLE_EXPIRES: "2020-01-01" },
      options,
    )
  ).status,
  404,
);
assert.equal(
  (
    await costSampleEndpoint(
      request({ fixture: "software", index: 15 }),
      env,
      options,
    )
  ).status,
  400,
);
assert.equal(
  (
    await costSampleEndpoint(
      request({ fixture: "software", index: 0, input: "supplied prompt" }),
      env,
      options,
    )
  ).status,
  400,
);
assert.equal(
  (
    await costSampleEndpoint(
      request(undefined, undefined, { Origin: "https://example.test" }),
      env,
      options,
    )
  ).status,
  403,
);
assert.equal(
  (
    await costSampleEndpoint(
      request({ fixture: "software", index: 1 }),
      env,
      options,
    )
  ).status,
  409,
);
assert.equal(calls, 0);
const pending = costSampleEndpoint(request(), env, options);
while (!calls) await new Promise((resolve) => setTimeout(resolve, 1));
assert.equal((await costSampleEndpoint(request(), env, options)).status, 409);
release();
const result = await (await pending).json();
assert.equal(result.outcome, "success");
assert.equal(result.providerCalls[0].usage.input_tokens, 1234);
const replay = await (await costSampleEndpoint(request(), env, options)).json();
assert.equal(replay.cached, true);
assert.equal(calls, 1);
assert.equal(
  (await DB.prepare("SELECT COUNT(*) n FROM ai_reservations").first()).n,
  1,
);
let paid = 0;
const blocked = await (
  await costSampleEndpoint(
    request({ fixture: "business", index: 0 }),
    { ...env, GOPLAN_MONTHLY_AI_CENTS: 0 },
    {
      adviser: async (_input, _env, fetcher) =>
        fetcher("https://api.typesafe.ai/v1/systemone", { body: "{}" }),
      fetcher: async () => {
        paid++;
        return Response.json({});
      },
    },
  )
).json();
assert.equal(blocked.error.code, "PLATFORM_BUDGET");
assert.equal(paid, 0);
assert.equal(
  (
    await costSampleEndpoint(
      request({ fixture: "software-saved", index: 0 }),
      env,
      options,
    )
  ).status,
  409,
);
assert.equal(
  (
    await costSampleEndpoint(
      request({ fixture: "software-research", index: 1 }),
      env,
      options,
    )
  ).status,
  400,
);
await DB.prepare(
  "INSERT INTO ai_reservations(id,owner,month,cents) VALUES('customer','customer','2026-12',25)",
).run();
const settled = await (
  await costSampleEndpoint(
    request({ fixture: "settle", index: 0 }),
    env,
    options,
  )
).json();
assert.equal(settled.settled, 1);
assert.equal(settled.retainedCents, 1);
assert.equal(
  (
    await DB.prepare(
      "SELECT cents FROM ai_reservations WHERE id='customer'",
    ).first()
  ).cents,
  25,
);
assert.equal(
  (await DB.prepare("SELECT COUNT(*) n FROM ai_reservations").first()).n,
  2,
);
DB.close();
console.log(
  "Cost samples require short-lived authentication, fixed cases, ordered durable receipts and the production budget.",
);
