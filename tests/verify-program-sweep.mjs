import { canPlace } from "../src/shared/course-placement.js";
import assert from "node:assert/strict";
import {
  DATA,
  generatePlan,
  fitDegreePrerequisites,
  restoreState,
  validatePlan,
} from "../src/shared/planner.js";
const conditions = {
  EGR4300: "Engineering internship requires verified French proficiency.",
  INT4012: "Fieldwork requires verified French proficiency.",
  INT4302: "Internship report follows completed fieldwork.",
  ECO2315: "BSESS economics option requires STA2401.",
  AER3302: "Aerospace option requires an additional prerequisite.",
};
let count = 0;
for (const program of DATA.programs.filter(
  (p) => p.level === "undergraduate",
)) {
  for (const track of program.tracks.length ? program.tracks : [{}]) {
    const { profile, courses } = fitDegreePrerequisites({
      program: program.id,
      track: track.id,
      startYear: 2026,
      summers: true,
    });
    const terms = generatePlan(profile);
    const issues = validatePlan(terms, courses, profile);
    for (const id of terms.find((t) => t.id === "pending")?.courses || []) {
      const course = courses.find((c) => c.id === id);
      if (["ECO2315", "AER3302"].includes(course.code))
        assert.ok(
          issues.some(
            (issue) => issue.id === id && issue.kind === "prerequisite-review",
          ),
        );
      assert.ok(
        conditions[course.code] && program.id !== "BBA",
        program.id + " " + track.id + ": " + course.code,
      );
    }
    const legacy = {
      version: 2,
      dataVersion: "aui-2025-26-r6-bsems-materials",
      terms,
      profile,
      completed: [],
    };
    assert.deepEqual(restoreState(legacy).terms, terms);
    assert.equal(restoreState(legacy).dataVersion, DATA.version);
    count++;
  }
}
assert.equal(count, 29);

const course = {
  code: "TEST",
  id: "test",
  title: "Sample",
  credits: 3,
  loadCredits: 3,
  rule: {
    all: ["PRE"],
    any: [],
    coreq: ["CO"],
    minCredits: 3,
    previousSeason: "Fall",
  },
};
const term = {
  id: "Spring-2027",
  season: "Spring",
  year: 2027,
  courses: ["test"],
};
const previous = {
  id: "Fall-2026",
  season: "Fall",
  year: 2026,
  courses: ["pre"],
};
const placements = { term, previous, offering: { allowed: true, reason: "" } };
assert.ok(
  canPlace(course, {
    done: new Set(["PRE"]),
    same: ["CO"],
    credits: 3,
    placement: placements,
  }).ok,
);
assert.deepEqual(
  canPlace(course, {
    done: new Set(["PRE"]),
    same: ["CO"],
    credits: 3,
    placement: {
      ...placements,
      offering: { allowed: false, reason: "Reported unavailable" },
    },
  }).reasons,
  ["Reported unavailable"],
);
for (const program of ["BSCSC", "BACS"]) {
  const { profile, courses } = fitDegreePrerequisites({
    program,
    confirmedFrenchInternshipPlacement: true,
  });
  const plan = generatePlan(profile);
  const internship = courses.find((c) =>
    ["EGR4300", "INT4012"].includes(c.code),
  );
  assert.ok(
    plan.some(
      (t) => t.season === "Summer" && t.courses.includes(internship.id),
    ),
  );
  assert.ok(
    !profile.priorCodes.includes("FRN3210"),
    "Placement confirmation must not award credit.",
  );
}
