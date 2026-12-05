import assert from "node:assert/strict";
import { adviseJourney } from "../server/journey-agent.mjs";
import { availableTargets, sanitizeRequest } from "../server/advisor.mjs";
import { questionnaireGoal } from "../src/questionnaire.js";
import { normalizeProfile } from "../src/shared/planner.js";
import { applyResearchRefresh } from "../src/research-refresh.js";
import { researchView } from "../src/journey-view.js";
import { localDatabase } from "../server/local-db.mjs";
import {
  RESEARCH_TIMEOUT_MS,
  RESEARCH_TOOL_CALLS,
  extractResearch,
  searchEvidence,
  publicUrl,
  researchFor,
} from "../server/research.mjs";
import {
  REQUEST_TIMEOUT_MS,
  REQUEST_BUDGET_USD,
} from "../server/request-policy.mjs";
import { researchCacheKey } from "../server/research-cache.mjs";
assert.equal(RESEARCH_TIMEOUT_MS, 60000);
assert.equal(RESEARCH_TOOL_CALLS, 4);
assert.equal(REQUEST_TIMEOUT_MS, 180000);
assert.equal(REQUEST_BUDGET_USD, 0.25);
const profile = normalizeProfile({ program: "BSCSC", track: "SE" }),
  partners = availableTargets("exchanges", profile),
  partner = partners[0];
const company = {
  id: "research-refreshco-ma",
  name: "RefreshCo",
  organizationType: "unknown",
  officialUrl: "https://refreshco.ma/about",
  sourceUrl: "https://refreshco.ma/about",
  sourceKind: "company",
  moroccoEvidence: "Based in Morocco.",
  moroccoSupportSnippet: "Based in Morocco.",
  organizationTypeEvidence: "",
  activity: "Builds software.",
  fit: "Software engineering experience.",
  fields: ["software"],
  supportSnippet: "Builds software.",
  sourcePublishedDate: "",
  limitations: ["Current vacancies need checking."],
};
const exchange = {
  id: partner.id,
  sourceUrl: partner.sourceUrl,
  academicFit: "Computing modules.",
  eligibilityEvidence: "Nomination required.",
  languageEvidence: "Unknown.",
  termEvidence: "Confirm term.",
  supportSnippet: "Computing modules.",
  sourcePublishedDate: "",
  limitations: ["Confirm with AUI."],
};
const docs = [
  {
    url: company.sourceUrl,
    content: "RefreshCo. Based in Morocco. Builds software.",
  },
  {
    url: partner.sourceUrl,
    content: "Computing modules. Nomination required.",
  },
];
const receipt = {
  status: "completed",
  output: [
    {
      type: "web_search_call",
      status: "completed",
      action: { type: "search", sources: docs },
    },
    {
      type: "web_search_call",
      status: "completed",
      action: { type: "search", sources: docs },
    },
    {
      type: "web_search_call",
      status: "completed",
      action: { type: "open_page", url: docs[0].url, sources: [docs[0]] },
    },
    {
      type: "web_search_call",
      status: "completed",
      action: { type: "open_page", url: docs[1].url, sources: [docs[1]] },
    },
  ],
};
const extracted = (value) =>
  Response.json({
    status: "completed",
    output: [
      { content: [{ type: "output_text", text: JSON.stringify(value) }] },
    ],
  });
const current = {
  internships: [
    {
      ...company,
      tier: "target",
      reason: "Original fit explanation",
      tierReason: "Original tier",
    },
  ],
  exchanges: [
    {
      ...partner,
      tier: "target",
      reason: "Original exchange fit",
      tierReason: "Original tier",
    },
  ],
};
const input = {
  stage: "targets",
  flowVersion: 5,
  researchOnly: true,
  programChosen: true,
  profile,
  questionnaire: {
    ambitions: "Research refresh integration fixture",
    activities: "Software engineering",
    strengths: "Mathematics",
  },
  currentRecommendation: current,
};
const DB = localDatabase(":memory:"),
  env = { DB, OPENAI_API_KEY: "fixture", OPENAI_WEB_RESEARCH: "on" };
let calls = 0,
  pass = 0;
const fetcher = async (_, init) => {
  calls++;
  const body = JSON.parse(init.body);
  assert.equal(
    body.model,
    "gpt-6-luna",
    "Research-only must not regenerate academic/target advice.",
  );
  if (body.tools) {
    assert.equal(body.max_tool_calls, 4);
    if (pass > 0) {
      assert.match(body.instructions, /do not research companies again/);
      assert.match(body.instructions, /Verify approved exchange/);
    }
    return Response.json(receipt);
  }
  assert.equal(body.text.format.name, "goplan_research");
  if (pass > 0)
    assert.equal(body.text.format.schema.properties.companies.maxItems, 0);
  return extracted({
    companies: pass === 0 ? [company] : [],
    exchanges: pass === 1 ? [exchange] : [],
    facts: [],
    gaps: [],
  });
};
const first = await adviseJourney(input, env, fetcher);
assert.equal(first.kind, "research");
assert.equal(first.research.status, "partial");
assert.deepEqual(first.research.missing, ["exchange information"]);
assert.equal(calls, 2);
assert.match(
  researchView(first.research, "targets"),
  /data-research-stage="targets"/,
);
assert.ok(
  !researchView(first.research, "targets").includes("data-agent-stage"),
);
pass = 2;
const failedRefresh = await adviseJourney(input, env, fetcher);
assert.equal(failedRefresh.research.status, "partial");
assert.ok(
  failedRefresh.research.sources.some((s) => s.url === company.sourceUrl),
  "A failed retry must retain verified findings.",
);
assert.equal(calls, 4);
pass = 1;
const second = await adviseJourney(input, env, fetcher);
assert.equal(second.research.status, "live");
assert.equal(calls, 6);
assert.ok(
  second.research.sources.some((s) => s.url === company.sourceUrl),
  "Retain previously verified company evidence.",
);
assert.ok(
  second.research.sources.some((s) => s.url === publicUrl(partner.sourceUrl)),
);
const third = await adviseJourney(input, env, () => {
  throw Error("Complete evidence should not be purchased again.");
});
assert.equal(third.research.status, "live");
// Normal recommendation requests must reuse complete fresh evidence too.
const normal = {
  ...sanitizeRequest({
    ...input,
    stage: "details",
    goal: questionnaireGoal(input.questionnaire),
  }),
  questionnaire: input.questionnaire,
  questionnaireRankings: {},
  refinement: "",
  seenTargetIds: { internships: [], exchanges: [] },
  currentTargets: current,
  researchOnly: false,
};
let duplicateCalls = 0;
const reused = await researchFor(
  normal,
  "targets",
  env,
  () => {
    duplicateCalls++;
    throw Error(
      "Fresh complete evidence must avoid repeated search and extraction.",
    );
  },
  { exchangeTargets: partners },
);
assert.equal(reused.status, "live");
assert.equal(calls, 6);
assert.equal(duplicateCalls, 0);
let freshSearches = 0;
await researchFor(
  { ...normal, refinement: "Find different companies for finance." },
  "targets",
  env,
  async () => {
    freshSearches++;
    return Response.json({ error: {} }, { status: 503 });
  },
  { exchangeTargets: partners },
);
assert.equal(
  freshSearches,
  1,
  "Changed interests/requests cannot silently reuse old evidence.",
);
const j = {
  profile: structuredClone(profile),
  details: { ...structuredClone(current), targetSummary: "Keep this summary" },
  internships: current.internships.map((t) => t.id),
  exchanges: current.exchanges.map((t) => t.id),
  agentStamps: { targets: "keep stamp" },
  advice: { academic: { program: "BSCSC" }, summary: "Original direction" },
};
const before = structuredClone(j);
// Even an unexpected extra decision field in a response must not change a plan.
second.evidenceUpdates.internships[0].reason = "Injected replacement reason";
second.evidenceUpdates.internships[0].name = "Injected new name";
applyResearchRefresh(j, "targets", second);
assert.deepEqual(j.profile, before.profile);
assert.deepEqual(j.internships, before.internships);
assert.deepEqual(j.exchanges, before.exchanges);
assert.deepEqual(j.agentStamps, before.agentStamps);
assert.deepEqual(j.advice, before.advice);
assert.equal(j.details.internships[0].name, before.details.internships[0].name);
assert.equal(
  j.details.internships[0].reason,
  before.details.internships[0].reason,
);
assert.equal(j.details.exchanges[0].reason, before.details.exchanges[0].reason);
assert.equal(j.details.targetSummary, before.details.targetSummary);
assert.ok(j.details.exchanges[0].researchSources?.length);
const bad = structuredClone(exchange);
bad.supportSnippet = "Guaranteed admission and paid internship.";
assert.throws(
  () =>
    extractResearch(
      {
        output: [
          {
            content: [
              {
                type: "output_text",
                text: JSON.stringify({
                  companies: [],
                  exchanges: [bad],
                  facts: [],
                }),
              },
            ],
          },
        ],
      },
      "BSCSC",
      searchEvidence(receipt),
      { exchangeTargets: partners },
    ),
  /No usable primary/,
);
const rows = (
  await DB.prepare("SELECT id,payload FROM research_evidence_cache").all()
).results;
assert.ok(rows.length);
assert.ok(
  rows.every(
    (r) =>
      /^[a-f0-9]{64}$/.test(r.id) &&
      !r.payload.includes("Research refresh integration fixture"),
  ),
);
const worker = await import("../server/research-cache.mjs?other-worker");
assert.ok(
  await worker.cachedResearch(DB, rows[0].id),
  "A fresh worker can retrieve retained evidence.",
);
const expiredKey = await researchCacheKey(["expired-research-fixture"]);
await DB.prepare(
  "INSERT INTO research_evidence_cache(id,payload,expires_at) VALUES(?,?,?)",
)
  .bind(expiredKey, rows[0].payload, Date.now() - 1)
  .run();
assert.equal(await worker.cachedResearch(DB, expiredKey), null);
DB.close();
console.log(
  "Passed partial evidence retention, missing-category-only research, no recommendation regeneration, unchanged choices/shortlists, trusted evidence boundaries, cross-worker cache and expiry. No live calls.",
);
