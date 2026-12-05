import assert from "node:assert/strict";
import fs from "node:fs";
import { handleApi } from "../server/api.mjs";
import {
  fetchOpenAI,
  openaiServiceError,
} from "../server/openai-transport.mjs";
import {
  fetchOpenAIResponse,
  reasoningEffort,
} from "../server/openai-response.mjs";
import {
  searchEvidence,
  retrieveEvidence,
  pageText,
  publicUrl,
} from "../server/research.mjs";
const status = (env) =>
  handleApi(new Request("https://planwithgoplan.com/api/status"), env);
const oldEnv = { GROQ_API_KEY: "fixture-old", AI_ACCESS_CODE: "test-demo" };
assert.equal(
  (await (await status(oldEnv)).json()).available,
  false,
  "A retired Groq credential cannot activate OpenAI.",
);
const env = {
  OPENAI_API_KEY: "fixture",
  OPENAI_MODEL: "gpt-6.1-sol",
  AI_ACCESS_CODE: "test-demo",
  OPENAI_WEB_RESEARCH: "off",
};
const current = await (await status(env)).json();
assert.equal(current.available, true);
assert.equal(current.provider, "openai");
assert.equal(current.model, "gpt-6.1-sol");
assert.ok(!JSON.stringify(current).includes("fixture"));
let calls = 0;
const request = new Request("https://planwithgoplan.com/api/advice", {
  method: "POST",
  headers: {
    Origin: "https://planwithgoplan.com",
    "Content-Type": "application/json",
    "X-GoPlan-Access": "test-demo",
  },
  body: JSON.stringify({
    stage: "direction",
    flowVersion: 5,
    questionnaire: { ambitions: "Build software." },
  }),
});
assert.equal(
  (
    await handleApi(request, oldEnv, {
      fetcher: async () => {
        calls++;
        throw Error("Unexpected call");
      },
    })
  ).status,
  503,
);
assert.equal(calls, 0);
const schema = {
  type: "object",
  properties: { answer: { type: "string" } },
  required: ["answer"],
  additionalProperties: false,
};
const body = {
  model: "gpt-6.1-sol",
  store: false,
  instructions: "Answer briefly.",
  input: "Synthetic question",
  max_output_tokens: 25000,
  reasoning: { effort: "high" },
  text: {
    format: {
      type: "json_schema",
      name: "protocol_test",
      strict: true,
      schema,
    },
  },
};
const wire = await fetchOpenAIResponse(
  {
    method: "POST",
    headers: { Authorization: "Bearer fixture" },
    body: JSON.stringify(body),
  },
  async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.deepEqual(JSON.parse(init.body), body);
    return Response.json({
      status: "completed",
      model: "gpt-6.1-sol",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: '{"answer":"Example"}' }],
        },
      ],
      usage: { input_tokens: 20, output_tokens: 4 },
    });
  },
);
assert.equal((await wire.json()).status, "completed");
let attempts = 0;
await fetchOpenAI(
  "fixture",
  {},
  async () => {
    if (++attempts === 1)
      throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
    return Response.json({ ok: true });
  },
  { pause: async () => {}, random: () => 0, maxAttempts: 3 },
);
assert.equal(attempts, 2);
attempts = 0;
await fetchOpenAI(
  "fixture",
  {},
  async () => {
    attempts++;
    return Response.json(
      { error: { code: "insufficient_quota" } },
      { status: 429 },
    );
  },
  { pause: async () => assert.fail("Never retry exhausted credit") },
);
assert.equal(attempts, 1);
assert.equal(
  openaiServiceError({ status: 429 }, { code: "insufficient_quota" }).status,
  503,
);
assert.equal(reasoningEffort(undefined), "medium");
assert.throws(() => reasoningEffort("ultra"), /Unsupported/);
const url = "https://primary.example.org/about";
const receipt = {
  status: "completed",
  output: [
    {
      type: "web_search_call",
      status: "completed",
      action: { type: "search", sources: [{ url }] },
    },
    {
      type: "message",
      content: [
        {
          type: "output_text",
          text: "Invented source https://invented.example.org",
          annotations: [
            { type: "url_citation", url: "https://invented.example.org" },
          ],
        },
      ],
    },
  ],
};
const evidence = searchEvidence(receipt);
assert.deepEqual(evidence.urls, [url]);
const fetched = await retrieveEvidence(evidence, async (u, init) => {
  assert.equal(u, url);
  assert.equal(init.headers.Authorization, undefined);
  assert.equal(init.redirect, "manual");
  return new Response(
    "<h1>Morocco &amp; software</h1><script>invented internships</script><p>Based in Casablanca.</p>",
    { headers: { "Content-Type": "text/html" } },
  );
});
assert.equal(fetched.documents.length, 1);
assert.match(fetched.documents[0].text, /Based in Casablanca/);
assert.ok(!fetched.documents[0].text.includes("invented internships"));
const blocked = await retrieveEvidence(
  evidence,
  async () =>
    new Response(null, {
      status: 302,
      headers: { Location: "https://127.0.0.1/private" },
    }),
);
assert.equal(blocked.urls.length, 0);
assert.equal(blocked.unavailable, 1);
assert.equal(pageText("<b>A &amp; B</b>"), "A & B");
assert.equal(publicUrl("https://8.8.8.8/private"), "");
for (const file of [
  "server/advisor.mjs",
  "server/journey-agent.mjs",
  "server/research.mjs",
])
  assert.ok(!fs.readFileSync(file, "utf8").includes("api.groq.com"));
console.log(
  "Passed OpenAI-only activation, native Responses, bounded reasoning, exhausted-credit handling, bounded retries, completed search receipts, direct page evidence, credential isolation and private redirect rejection. No live calls.",
);
