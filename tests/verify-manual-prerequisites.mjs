import assert from "node:assert/strict";
import { DATA, coursesFor, normalizeProfile } from "../src/shared/planner.js";
import { newJourney, suggestChoices, makePlan } from "../src/guidance.js";
import {
  addManualCourse,
  editManualCourse,
  removeManualCourse,
} from "../src/manual-plan.js";
import {
  manualRule,
  manualPrerequisiteIssues,
  degreeBalance,
  manualChangeMessage,
} from "../src/manual-checks.js";
const profile = normalizeProfile({ program: "BSCSC", track: "CSYS" }),
  canonical = coursesFor(profile);
const row = (code) =>
  structuredClone(
    canonical.find((c) => c.code === code) || {
      ...DATA.courses[code],
      id: code.toLowerCase(),
      code,
      loadCredits: DATA.courses[code].credits,
      kind: "core",
      category: "Added courses",
      rule: manualRule(profile, DATA.courses[code]),
    },
  );
function fixture(entries) {
  const plan = {
    profile: structuredClone(profile),
    courses: [],
    terms: ["Fall-2026", "Spring-2027", "Fall-2027", "Spring-2028"].map(
      (id) => ({
        id,
        season: id.split("-")[0],
        year: +id.split("-")[1],
        courses: [],
        lc: false,
        exchange: false,
      }),
    ),
    tracking: {},
  };
  for (const [code, term, status = "planned"] of entries) {
    const c = row(code);
    plan.courses.push(c);
    plan.terms.find((t) => t.id === term).courses.push(c.id);
    plan.tracking[c.id] = { status };
  }
  return plan;
}
let n = 0;
function test(name, fn) {
  fn();
  n++;
  console.log("PASS " + name);
}
test("A missing prerequisite rejects adding, moving and replacement atomically", () => {
  const p = fixture([
      ["CSC1401", "Fall-2027"],
      ["PSY1301", "Fall-2026"],
    ]),
    before = JSON.stringify(p);
  assert.throws(
    () => addManualCourse(p, { courseCode: "CSC2302", termId: "Spring-2027" }),
    /CSC1401.*earlier/,
  );
  assert.throws(
    () =>
      editManualCourse(p, {
        id: "PSY1301".toLowerCase(),
        courseCode: "CSC2302",
        termId: "Fall-2026",
      }),
    /CSC1401.*earlier/,
  );
  assert.equal(JSON.stringify(p), before);
});
test("Same-semester prerequisites and later completed courses do not qualify", () => {
  let p = fixture([["CSC1401", "Fall-2026", "completed"]]);
  p.profile.priorCodes = ["CSC1401"];
  assert.throws(
    () => addManualCourse(p, { courseCode: "CSC2302", termId: "Fall-2026" }),
    /earlier/,
  );
  p = fixture([["CSC1401", "Fall-2027", "completed"]]);
  p.profile.priorCodes = ["CSC1401"];
  assert.throws(
    () => addManualCourse(p, { courseCode: "CSC2302", termId: "Spring-2027" }),
    /earlier/,
  );
});
test("Earlier planned/completed prerequisites qualify, but failed attempts do not", () => {
  for (const status of ["planned", "completed", "in-progress"])
    assert.ok(
      addManualCourse(fixture([["CSC1401", "Fall-2026", status]]), {
        courseCode: "CSC2302",
        termId: "Spring-2027",
      }).courses.some((c) => c.code === "CSC2302"),
    );
  for (const status of ["retake"])
    assert.throws(
      () =>
        addManualCourse(fixture([["CSC1401", "Fall-2026", status]]), {
          courseCode: "CSC2302",
          termId: "Spring-2027",
        }),
      /CSC1401/,
    );
  const p = fixture([["CSC1401", "Fall-2026"]]);
  p.tracking.csc1401.grade = "F";
  assert.throws(
    () => addManualCourse(p, { courseCode: "CSC2302", termId: "Spring-2027" }),
    /CSC1401/,
  );
});
test("OR prerequisites accept either eligible earlier alternative", () => {
  assert.ok(
    addManualCourse(fixture([["MTH1311", "Fall-2026"]]), {
      courseCode: "ACC2301",
      termId: "Spring-2027",
    }),
  );
  assert.throws(
    () =>
      addManualCourse(fixture([]), {
        courseCode: "ACC2301",
        termId: "Fall-2026",
      }),
    /one of/,
  );
});
test("Corequisites can be earlier or concurrent, not later", () => {
  assert.ok(
    addManualCourse(fixture([["FAS1220", "Fall-2026"]]), {
      courseCode: "ENG1301",
      termId: "Fall-2026",
    }),
  );
  assert.throws(
    () =>
      addManualCourse(fixture([["FAS1220", "Spring-2027"]]), {
        courseCode: "ENG1301",
        termId: "Fall-2026",
      }),
    /this semester or an earlier/,
  );
});
test("Prior external credits qualify; a course cannot satisfy itself", () => {
  const p = fixture([]);
  p.profile.priorCodes = ["CSC1401"];
  assert.ok(addManualCourse(p, { courseCode: "CSC2302", termId: "Fall-2026" }));
  const q = fixture([["CSC2302", "Fall-2026"]]);
  q.profile.priorCodes = ["CSC2302"];
  assert.ok(manualPrerequisiteIssues(q).some((i) => i.id === "csc2302"));
});
test("Moving a prerequisite after its dependent is rejected, deleting remains possible", () => {
  const p = fixture([
    ["CSC1401", "Fall-2026"],
    ["CSC2302", "Spring-2027"],
  ]);
  assert.throws(
    () => editManualCourse(p, { id: "csc1401", termId: "Fall-2027" }),
    /CSC2302.*without its prerequisites/,
  );
  const removed = removeManualCourse(p, "csc1401");
  assert.ok(degreeBalance(removed).missing.some((c) => c.code === "CSC1401"));
  assert.ok(
    degreeBalance(removed).prerequisites.some((i) => i.id === "csc2302"),
  );
});
test("An existing later course moves once and produces the explanatory message", () => {
  const p = fixture([
      ["CSC1401", "Fall-2026"],
      ["CSC2302", "Spring-2028"],
    ]),
    change = { courseCode: "CSC2302", termId: "Fall-2027" },
    after = addManualCourse(p, change);
  assert.equal(after.courses.filter((c) => c.code === "CSC2302").length, 1);
  assert.ok(
    after.terms.find((t) => t.id === "Fall-2027").courses.includes("csc2302"),
  );
  assert.ok(
    !after.terms
      .find((t) => t.id === "Spring-2028")
      .courses.includes("csc2302"),
  );
  assert.match(
    manualChangeMessage(p, after, change),
    /moved to Fall 2027.*Removed from Spring 2028/,
  );
});
test("Replacing with a later course merges duplicates and identifies missing original requirement", () => {
  const p = fixture([
      ["CSC1401", "Fall-2026"],
      ["MTH1311", "Fall-2026"],
      ["CSC2302", "Spring-2028"],
    ]),
    change = { id: "mth1311", courseCode: "CSC2302", termId: "Fall-2027" },
    after = editManualCourse(p, change);
  assert.equal(after.courses.filter((c) => c.code === "CSC2302").length, 1);
  assert.ok(degreeBalance(after).missing.some((c) => c.code === "MTH1311"));
  assert.match(
    manualChangeMessage(p, after, change),
    /Removed from Spring 2028/,
  );
  assert.throws(
    () =>
      editManualCourse(p, {
        id: "csc2302",
        courseCode: "CSC1401",
        termId: "Spring-2028",
      }),
    /already in Fall 2026/,
  );
});
test("Business prerequisites honor the student school, including Engineering Economics", () => {
  const p = fixture([
    ["ACC2301", "Fall-2026"],
    ["EGR2302", "Fall-2026"],
  ]);
  assert.ok(
    addManualCourse(p, { courseCode: "MKT3301", termId: "Spring-2027" }),
  );
  assert.throws(
    () =>
      addManualCourse(fixture([["ACC2301", "Fall-2026"]]), {
        courseCode: "MKT3301",
        termId: "Spring-2027",
      }),
    /EGR2302/,
  );
});
test("Credit thresholds use earlier distinct courses, not future completions or repeats", () => {
  const p = fixture([
    ["CSC2302", "Fall-2026"],
    ["MTH2320", "Fall-2026"],
  ]);
  assert.throws(
    () => addManualCourse(p, { courseCode: "CSC3323", termId: "Spring-2027" }),
    /60 earlier credits/,
  );
});
test("Outside-degree catalogue prerequisites are not silently dropped", () => {
  assert.throws(
    () =>
      addManualCourse(fixture([]), {
        courseCode: "FIN4304",
        termId: "Fall-2026",
      }),
    /FIN3301.*GBU3311/,
  );
});
test("Catalogue corequisites are checked even when the importer kept them in text", () => {
  const p = fixture([["CHE1402", "Fall-2026"]]);
  assert.throws(
    () => addManualCourse(p, { courseCode: "EGR3304", termId: "Spring-2027" }),
    /EGR2412.*this semester or an earlier/,
  );
});
test("Degree balance stays exact across deletion, re-addition and extra unrelated courses", () => {
  let j = newJourney();
  j.profile = profile;
  j.profile = suggestChoices(j).profile;
  const p = makePlan(j),
    initial = degreeBalance(p);
  assert.equal(initial.missing.length, 0);
  assert.equal(initial.extra.length, 0);
  const required = p.courses.find((c) => c.code === "MTH1311"),
    removed = removeManualCourse(p, required.id);
  assert.ok(degreeBalance(removed).missing.some((c) => c.code === "MTH1311"));
  assert.equal(degreeBalance(removed).netCredits, -3);
  const restore = addManualCourse(removed, {
    courseCode: "MTH1311",
    termId: p.terms.find((t) => t.courses.includes(required.id)).id,
  });
  assert.equal(degreeBalance(restore).missing.length, 0);
  const extra = addManualCourse(removed, {
    courseCode: "FRE1301",
    termId: removed.terms.find((t) => t.id !== "pending").id,
  });
  const b = degreeBalance(extra);
  assert.ok(b.missing.some((c) => c.code === "MTH1311"));
  assert.ok(b.extra.some((c) => c.code === "FRE1301"));
  assert.equal(b.netCredits, 0);
});
test("Uncoded language requirements can be deleted, re-added and completed without invented codes", () => {
  let j = newJourney();
  j.profile = profile;
  const p = makePlan(j),
    c = p.courses.find((c) => !c.code && /French/.test(c.title)),
    term = p.terms.find((t) => t.courses.includes(c.id));
  const after = addManualCourse(removeManualCourse(p, c.id), {
    courseCode: "slot:" + c.id,
    termId: term.id,
  });
  assert.ok(!degreeBalance(after).missing.some((x) => x.id === c.id));
  const added = after.courses.find((x) => x.manualRequirementId === c.id),
    complete = editManualCourse(after, { id: added.id, status: "completed" });
  assert.equal(complete.tracking[added.id].status, "completed");
  assert.ok(!added.code);
});
test("Approved elective alternatives fill a slot once; unrelated courses and repeated attempts do not", () => {
  let j = newJourney();
  j.profile = profile;
  j.profile = suggestChoices(j).profile;
  const p = makePlan(j),
    c = p.courses.find((c) => c.id === "bscsc-history"),
    term = p.terms.find((t) => t.courses.includes(c.id));
  let after = removeManualCourse(p, c.id);
  after = addManualCourse(after, { courseCode: "HIS1301", termId: term.id });
  assert.ok(!degreeBalance(after).missing.some((x) => x.id === c.id));
  after = addManualCourse(after, {
    courseCode: "HIS1301",
    termId: term.id,
    anotherAttempt: true,
  });
  assert.ok(degreeBalance(after).extra.some((x) => x.code === "HIS1301"));
});
console.log("Passed " + n + " manual prerequisite and degree-balance groups.");
