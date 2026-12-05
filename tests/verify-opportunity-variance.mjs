import assert from "node:assert/strict";
import fs from "node:fs";
import OPPORTUNITIES from "../src/opportunities.js";
import { availableTargets, advise } from "../server/advisor.mjs";
import {
  rankOpportunityTargets,
  opportunityInterests,
} from "../server/opportunity-matching.mjs";
import { requestAdvice } from "../src/ai-client.js";
import {
  newJourney,
  makePlan,
  validateSavedWorkspace,
  emptyWorkspace,
} from "../src/guidance.js";
import { acceptAdvice } from "../src/journey-state.js";
import { agentContext } from "../src/agent-context.js";
import { openaiFixture } from "../tests/openai-fixture.mjs";
assert.equal(OPPORTUNITIES.internships.length, 185);
assert.equal(OPPORTUNITIES.exchanges.length, 38);
const original = JSON.parse(
    fs.readFileSync("data/guidance/exchanges-v4.json", "utf8"),
  ),
  expansion = JSON.parse(
    fs.readFileSync("data/guidance/opportunities-expansion-v12.json", "utf8"),
  );
for (const patch of expansion.exchangePatches) {
  const old = original.exchanges.find((t) => t.id === patch.id),
    record = OPPORTUNITIES.exchanges.find((t) => t.id === patch.id);
  assert.ok(old);
  assert.equal(record.scheme, old.scheme);
  assert.equal(record.term, old.term);
  assert.equal(record.availabilityConfirmed, false);
  assert.ok(old.constraints.every((x) => record.constraints.includes(x)));
  assert.ok(
    record.sources.some((s) => s.primary && s.checkedAt === "2026-10-17"),
  );
  assert.ok(!record.graduateAccessVerified);
}
const profile = (program, track, text) => ({
  profile: { program, track },
  questionnaire: { ambitions: text, activities: text, strengths: text },
});
const health = profile(
    "BSCSC",
    "SE",
    "Healthcare ultrasound software and medical artificial intelligence",
  ),
  finance = profile("BBA", "FIN", "Banking finance accounting investment risk"),
  media = profile(
    "BBA",
    "MKT",
    "Creative marketing film media storytelling advertising",
  ),
  environment = profile(
    "BSESS",
    "",
    "Water climate agriculture environmental policy",
  );
const top = (r, type = "internships", n = 5) =>
  rankOpportunityTargets(availableTargets(type, r.profile), r, type, {
    limit: n,
  });
const overlap = (a, b) => a.filter((t) => b.some((x) => x.id === t.id)).length;
assert.ok(top(health).some((t) => t.id === "deepecho"));
assert.ok(top(finance).some((t) => t.id === "cih-bank"));
assert.ok(
  top(environment).every(
    (t) =>
      t.matchThemes.includes("environment") ||
      t.matchThemes.includes("agriculture"),
  ),
  "The expanded pool must retain environmental/agricultural subject fit rather than a fixed brand.",
);
assert.ok(top(media).some((t) => t.matchThemes.includes("media")));
assert.ok(
  overlap(top(finance), top(media)) <= 2,
  "Different interests within the same degree must produce different preferred hosts.",
);
assert.ok(overlap(top(health), top(environment)) <= 1);
assert.ok(overlap(top(finance, "exchanges"), top(media, "exchanges")) <= 2);
assert.deepEqual(
  top(health).map((t) => t.id),
  rankOpportunityTargets(
    [...availableTargets("internships", health.profile)].reverse(),
    health,
    "internships",
    { limit: 5 },
  ).map((t) => t.id),
  "Input file order must not determine the preferred names.",
);
assert.equal(
  opportunityInterests({
    profile: {},
    questionnaire: { ambitions: "Undecided" },
  }).degree,
  "Undecided",
);
let bodies = [];
const fetcher = async (_, init) => {
  const b = JSON.parse(init.body),
    c = JSON.parse(b.input);
  bodies.push(c);
  assert.ok(c.companies.length <= 24);
  assert.ok(c.exchangeDestinations.length <= 20);
  assert.ok(c.profileMatching.themes.length);
  const items = (rs) =>
    rs.slice(0, 5).map((t, i) => ({
      id: t.id,
      tier: i < 3 ? "reach" : i === 3 ? "target" : "safety",
      reason: "Relevant activities for your goals.",
      tierReason: "A preparation and research strategy.",
      industryReason: "Subject fit inferred from the official record.",
      answerIds: ["ambitions"],
      evidenceIds: [],
    }));
  return openaiFixture({
    status: "completed",
    output: [
      {
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              summary: "Profile-matched suggestions.",
              internships: items(c.companies),
              exchanges: items(c.exchangeDestinations),
              update: {
                summary: "Different supported suggestions.",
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
const env = {
    OPENAI_API_KEY: "synthetic-variance-only",
    OPENAI_WEB_RESEARCH: "off",
    GOPLAN_TOKEN_COUNTER: async () => 1000,
  },
  j = newJourney();
j.profile = { ...j.profile, ...health.profile };
j.questionnaire = health.questionnaire;
j.programChosen = true;
const input = () => ({
  stage: "targets",
  flowVersion: 5,
  programChosen: true,
  profile: j.profile,
  questionnaire: j.questionnaire,
  ...agentContext(j, "targets"),
});
const first = await advise(input(), env, fetcher);
acceptAdvice(j, "targets", first);
const visibleTargets = (items) =>
  items.map(({ id, name, tier, reason, tierReason, industryReason }) => ({
    id,
    name,
    tier,
    reason,
    tierReason,
    industryReason,
  }));
const initialExchanges = visibleTargets(j.details.exchanges);
j.refinements.targets =
  "Show different Moroccan internship companies; keep my exchanges.";
const second = await advise(input(), env, fetcher);
assert.equal(overlap(first.internships, second.internships), 0);
assert.deepEqual(visibleTargets(second.exchanges), initialExchanges);
acceptAdvice(j, "targets", second);
const third = await advise(input(), env, fetcher);
assert.equal(
  overlap([...first.internships, ...second.internships], third.internships),
  0,
  "Repeated alternatives must not cycle back to earlier names.",
);
acceptAdvice(j, "targets", third);
const restored = validateSavedWorkspace(
  JSON.parse(
    JSON.stringify({
      ...emptyWorkspace(),
      phase: "saved",
      plan: makePlan(j),
      journey: j,
    }),
  ),
);
assert.ok(
  newJourney(restored.plan).seenTargetIds.internships.includes(
    first.internships[0].id,
  ),
);
assert.equal(
  bodies.length,
  3,
  "Diversity must not require extra model requests or retries.",
);
console.log(
  "Passed 185 sourced hosts, 38 AUI-listed institutions, inherited route restrictions, profile-dependent priorities, deterministic ordering, bounded model pools, alternatives without repeated/cycled names, preserved exchange lists and saved history. No live calls.",
);
