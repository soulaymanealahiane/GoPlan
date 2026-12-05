import assert from "node:assert/strict";
import { DATA, coursesFor, normalizeProfile } from "../src/shared/planner.js";
import { courseGroups, courseGroupKey } from "../src/course-groups.js";
import { courseDetailFacts } from "../src/course-details.js";
import { dashboardCopy } from "../src/dashboard-copy.js";
import { dashboardView } from "../src/dashboard-view.js";
import { createDashboardController } from "../src/dashboard-controller.js";
import { newJourney, makePlan, emptyWorkspace } from "../src/guidance.js";
const profile = normalizeProfile({
    program: "BSCSC",
    track: "SE",
    minor: "business-administration",
  }),
  rows = coursesFor(profile);
assert.equal(
  courseGroupKey(
    rows.find((c) => c.id === "bscsc-arabic"),
    profile,
  ),
  "general",
);
assert.equal(
  courseGroupKey(
    rows.find((c) => c.id === "mth1311"),
    profile,
  ),
  "common",
);
const devops = rows.find((c) => c.code === "CSC4307");
assert.deepEqual(devops.rule.all, ["CSC3324", "CSC3351"]);
assert.deepEqual(devops.rule.any, []);
assert.equal(
  devops.rule.minCredits,
  0,
  "Do not retain the conflicting catalog classification condition.",
);
const stale = {
  ...devops,
  prerequisiteText: "CSC3324 or CSC3373; junior classification",
  rule: { all: [], any: ["CSC3324", "CSC3373"], coreq: [], minCredits: 60 },
};
const facts = courseDetailFacts(stale, profile);
assert.equal(facts.source.label, "Program sheet");
assert.equal(facts.source.page, 2);
assert.ok(!JSON.stringify(facts.facts).includes("CSC3373"));
assert.ok(!JSON.stringify(facts.facts).includes("60"));
const blank = courseDetailFacts(
  rows.find((c) => c.code === "MTH1311"),
  profile,
);
assert.deepEqual(
  blank.facts,
  [],
  "No generic filler is needed for a course without prerequisites.",
);
const artProfile = normalizeProfile({
  ...profile,
  choices: { "bscsc-arts": "ART1302" },
});
assert.equal(
  coursesFor(artProfile).find((c) => c.id === "bscsc-arts").title,
  "Dance & Choreography",
);
const bba = coursesFor({ program: "BBA", track: "FIN" }),
  internship = bba.find((c) => c.code === "INT4301");
assert.ok(!bba.some((c) => c.code === "INT4001"));
assert.deepEqual(internship.rule.all, ["GBU3203", "ACC3201"]);
assert.deepEqual(bba.find((c) => c.code === "ENG1301").rule.coreq, ["FAS0210"]);
assert.ok(
  DATA.programs.find((p) => p.id === "BACS").source.file.includes("catalogue"),
  "The historical 2019-2021 sheet must not replace the applicable curriculum.",
);
const copies = [
  "overview",
  "direction",
  "courses",
  "opportunities",
  "semesters",
].map((panel) => dashboardCopy(panel));
assert.equal(new Set(copies.map((c) => c.placeholder)).size, 5);
assert.notEqual(
  dashboardCopy("opportunities", "", "exchanges").placeholder,
  dashboardCopy("opportunities").placeholder,
);
const j = newJourney();
j.profile = profile;
j.programChosen = true;
const plan = makePlan(j);
let state = {
  ...emptyWorkspace(),
  phase: "saved",
  plan,
  journey: newJourney(plan),
};
for (const panel of [
  "overview",
  "direction",
  "courses",
  "opportunities",
  "semesters",
]) {
  const html = dashboardView(state, { dashboardPanel: panel });
  for (const text of [
    "My plans",
    "adviser checks",
    "More startups? A different minor?",
    "Make it more you",
  ])
    assert.ok(!html.includes(text), text + " should not appear.");
  assert.ok(!html.includes("Start over"));
}
let modal = "";
const runtime = { dashboardPanel: "courses", courseGroup: "general" };
const controller = createDashboardController({
  runtime,
  read: () => state,
  account: () => ({ firstName: "Demo" }),
  modal: (s) => {
    modal = s;
  },
  head: (t) => t,
  close() {},
  render() {},
  changed() {},
  persist() {},
  notify() {},
  startWorkspace: async (next) => {
    state = next;
  },
});
await controller.click({ dataset: { action: "dashboard-change" } });
assert.ok(modal.includes("Which course would you like to change?"));
assert.ok(!modal.includes("startups"));
await controller.click({
  dataset: { action: "dashboard-course", courseId: devops.id },
});
assert.ok(modal.includes("CSC3324 + CSC3351"));
assert.ok(!modal.includes("CSC3373"));
assert.ok(!modal.includes("GoPlan checks the course sequence"));
await controller.click({
  dataset: { action: "dashboard-course", courseId: "mth1311" },
});
assert.ok(!modal.includes("<summary>Course details</summary>"));
await controller.click({ dataset: { action: "dashboard-pace" } });
assert.ok(modal.includes("Language Center semesters"));
assert.ok(!modal.includes("Language preparation"));
const beforeRestart = JSON.stringify(state);
await controller.click({ dataset: { action: "dashboard-confirm-restart" } });
assert.equal(
  JSON.stringify(state),
  beforeRestart,
  "The service has no start-over action.",
);
console.log(
  "Passed General education grouping, section-specific prompts, factual details without filler, applicable program-sheet precedence, stale detail correction, one-plan controls and a clean restart. No live calls.",
);
