import { serviceFixture } from "../tests/service-fixture.mjs";
import { openaiFixture } from "../tests/openai-fixture.mjs";
import assert from "node:assert/strict";
import { localDatabase } from "../server/local-db.mjs";
import {
  recordUsage,
  analyticsSnapshot,
  channelFor,
} from "../server/analytics.mjs";
import { handleApi } from "../server/api.mjs";
import { testSession } from "../tests/session-fixture.mjs";
import { newJourney } from "../src/guidance.js";
const DB = localDatabase(":memory:"),
  env = {
    GOPLAN_TOKEN_COUNTER: async () => 8000,
    DB,
    ANALYTICS_ENABLED: "true",
    AI_ACCESS_CODE: "fixture-demo",
    FEEDBACK_REVIEW_KEY: "fixture-private",
    OPENAI_API_KEY: "fixture",
    OPENAI_WEB_RESEARCH: "off",
  },
  live = "https://goplan-aui-demo-k7m9.salahiane9.chatgpt.site";
const usageSession = await testSession(DB, "usage-fixture");
const serviceActions = await serviceFixture(DB, "usage-fixture");
const admin = (key = "fixture-private", origin = live) =>
  handleApi(
    new Request(live + "/api/admin/analytics", {
      headers: { Authorization: "Bearer " + key, Origin: origin },
    }),
    env,
  );
assert.equal((await admin("fixture-demo")).status, 401);
assert.equal(
  (await admin("fixture-private", "https://other.example")).status,
  403,
);
assert.equal(channelFor("https://app.goplan.local"), "android");
assert.equal(channelFor("http://localhost:4317"), "local");
const sample = {
  stage: "direction",
  channel: "web",
  durationMs: 1500,
  providerCalls: 2,
  inputTokens: 300,
  outputTokens: 25,
};
await recordUsage(env, sample);
await recordUsage(env, sample);
await recordUsage(env, { ...sample, channel: "local" });
await recordUsage({ ...env, ANALYTICS_ENABLED: "false" }, sample);
let data = await analyticsSnapshot(env);
assert.equal(data.totals.operations, 2);
assert.equal(data.totals.durationMs, 3000);
assert.equal(data.rows.length, 1);
await recordUsage(env, sample, Date.now() - 92 * 86400000);
await recordUsage(env, { ...sample, outcome: "error" });
assert.equal(
  (await DB.prepare("SELECT COUNT(*) AS n FROM usage_daily").first()).n,
  2,
  "Expired aggregates removed on next write",
);
const post = (path, body, headers = {}) =>
  new Request(live + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...usageSession,
      Origin: live,
      ...headers,
    },
    body: JSON.stringify(body),
  });
assert.equal(
  (
    await handleApi(
      post("/api/usage", { event: "plan_saved", name: "PRIVATE STUDENT" }),
      env,
    )
  ).status,
  400,
);
assert.equal(
  (
    await handleApi(
      post(
        "/api/usage",
        { event: "plan_saved" },
        { Cookie: "", "X-GoPlan-Access": "fixture-demo" },
      ),
      env,
    )
  ).status,
  401,
);
assert.equal(
  (await handleApi(post("/api/usage", { event: "plan_saved" }), env)).status,
  200,
);
const j = newJourney();
j.programChosen = true;
j.profile.program = "BSCSC";
const query = {
  ...j,
  stage: "question",
  question: "Does every minor requirement need to be satisfied?",
};
let calls = 0;
const fetcher = async () => {
  calls++;
  return openaiFixture({
    status: "completed",
    usage: { input_tokens: 120, output_tokens: 45 },
    output: [
      {
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              answer: "Check all minor requirements with your adviser.",
              update: {
                summary: "Explained requirements.",
                changes: [],
                limitations: [],
              },
            }),
          },
        ],
      },
    ],
  });
};
const response = await handleApi(
  post(
    "/api/advice",
    { ...query, serviceAction: serviceActions[0] },
    { "X-GoPlan-Session": "analytics-fixture-session" },
  ),
  env,
  { fetcher },
);
assert.equal(response.status, 200);
assert.equal(
  (
    await handleApi(
      post(
        "/api/advice",
        { ...query, serviceAction: serviceActions[0] },
        { "X-GoPlan-Session": "analytics-fixture-session" },
      ),
      env,
      { fetcher },
    )
  ).status,
  200,
);
assert.equal(calls, 1);
data = await (await admin()).json();
assert.equal(data.totals.operations, 5);
assert.equal(data.totals.cached, 1);
assert.equal(data.totals.providerCalls, 7);
assert.equal(data.totals.inputTokens, 1020);
assert.equal(data.totals.outputTokens, 120);
assert.ok(!JSON.stringify(data).includes("PRIVATE"));
assert.ok(!JSON.stringify(data).includes("Does every minor"));
assert.equal(data.rows.find((r) => r.kind === "event").count, 1);
const broken = {
  ...env,
  DB: {
    prepare(sql) {
      if (sql.includes("auth_sessions")) return DB.prepare(sql);
      throw Error("Fixture storage unavailable");
    },
  },
};
assert.equal(
  (await handleApi(post("/api/usage", { event: "plan_updated" }), broken))
    .status,
  200,
  "Measurement failure never blocks the planner",
);
const healthyAdvice = await handleApi(
  post(
    "/api/advice",
    {
      ...query,
      serviceAction: serviceActions[0],
      question: "Explain my minor requirements.",
    },
    { "X-GoPlan-Session": "analytics-fixture-other" },
  ),
  broken,
  { fetcher },
);
assert.equal(
  healthyAdvice.status,
  503,
  "Do not charge for advice when its durable concurrency guard is unavailable",
);
DB.close();
console.log(
  "Passed private analytics authorization, aggregates, local/disabled exclusion, retention, PII rejection, cache/provider accounting, non-blocking measurement failure and guarded advice when lease storage fails. No live AI calls.",
);
