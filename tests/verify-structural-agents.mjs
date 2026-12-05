import assert from "node:assert/strict";
import { advise as rawAdvise, availableTargets } from "../server/advisor.mjs";
import { openaiFixture } from "../tests/openai-fixture.mjs";
import { AXES } from "../src/evidence.js";
import { normalizeProfile, coursesFor } from "../src/shared/planner.js";
import {
  newJourney,
  makePlan,
  suggestChoices,
  validateSavedWorkspace,
  emptyWorkspace,
} from "../src/guidance.js";
import { planningWorkspace, buildStudentPlan } from "../src/student-context.js";
import { acceptAdvice } from "../src/journey-state.js";
import { buildProposal } from "../src/workspace-flow.js";
import { replanSnapshot, proposeReplan } from "../src/replanning.js";
import { agentContext } from "../src/agent-context.js";
import { editRoadmap } from "../src/roadmap-edit.js";
import { opportunityEdits } from "../server/opportunity-edits.mjs";
import { localDatabase } from "../server/local-db.mjs";
import { testSession } from "../tests/session-fixture.mjs";
import {
  serviceEntitlement,
  allowanceView,
} from "../server/service-allowance.mjs";
import { handleApi } from "../server/api.mjs";
import { createDashboardController } from "../src/dashboard-controller.js";

const env = {
  OPENAI_API_KEY: "synthetic-structural-fixture",
  OPENAI_WEB_RESEARCH: "off",
  OPENAI_DIRECTION_RESEARCH: "off",
  GOPLAN_TOKEN_COUNTER: async () => 1000,
};
const response = (value) =>
  openaiFixture({
    status: "completed",
    model: "fixture",
    output: [
      { content: [{ type: "output_text", text: JSON.stringify(value) }] },
    ],
  });
const update = {
  summary: "Model prose is not the edit receipt.",
  changes: [],
  limitations: [],
};
const q = {
  ambitions: "Build useful software and finance products.",
  activities: "Design systems and analyze businesses.",
  strengths: "Mathematics and programming.",
};
const direction = (academic) => ({
  kind: "recommend",
  summary: "Your direction.",
  academic: {
    ...academic,
    rationale: "Matches your goals.",
    focusRationale: "Build useful skills.",
    secondFocusRationale: "Complementary skills.",
    minorRationale: "Relevant knowledge.",
  },
  themes: [],
  questions: [],
  tradeoffs: [],
  assessment: Object.keys(AXES).map((axis) => ({
    axis,
    explanation: "Connected to the stated goals.",
    answerIds: ["ambitions"],
    evidenceIds: [],
  })),
  intent: "update",
  answer: "",
  update,
});
const baseJourney = newJourney();
baseJourney.programChosen = true;
baseJourney.questionnaire = q;
baseJourney.profile = normalizeProfile({
  ...baseJourney.profile,
  track: "SE",
  gpa: 3.5,
  choices: {
    "bscsc-free-1": "MTH2304",
    "bscsc-free-2": "ACC2301",
    "bscsc-arts": "ART1301",
    "bscsc-history": "HIS1301",
    "bscsc-humanities": "LIT2301",
  },
});
baseJourney.details = {
  summary: "Your choices.",
  choices: baseJourney.profile.choices,
  internships: availableTargets("internships", baseJourney.profile)
    .slice(0, 5)
    .map((t, i) => ({
      ...t,
      tier: i < 3 ? "reach" : i === 3 ? "target" : "safety",
      reason: "Retain this explanation.",
    })),
  exchanges: availableTargets("exchanges", baseJourney.profile)
    .slice(0, 5)
    .map((t, i) => ({
      ...t,
      tier: i < 3 ? "reach" : i === 3 ? "target" : "safety",
      reason: "Retain this exchange.",
    })),
};
const base = makePlan(baseJourney),
  term = "Fall-2026";
const input = (j, stage, refinement, plan) => ({
  ...j,
  stage,
  flowVersion: 5,
  ...agentContext(j, stage),
  refinement,
  ...(plan ? { plan: replanSnapshot(plan), currentTerm: term } : {}),
});
const advise = (j, stage, text, provider, plan) =>
  rawAdvise(input(j, stage, text, plan), env, provider);

// Exact academic edits and removals must preserve unrequested choices and targets.
const academic = {
  program: "BSCSC",
  track: "CSYS",
  secondTrack: "AI",
  minor: "business-administration",
};
let result = await advise(
  baseJourney,
  "direction",
  "Change my primary specialization to Computer Systems, add AI as the second, and add the Business Administration minor.",
  async () => response(direction(academic)),
);
assert.match(result.update.summary, /Computer Systems|second focus/);
const changed = structuredClone(baseJourney);
acceptAdvice(changed, "direction", result);
assert.equal(changed.profile.track, "CSYS");
assert.equal(changed.profile.secondTrack, "AI");
assert.equal(changed.profile.minor, "business-administration");
assert.deepEqual(changed.details.internships, baseJourney.details.internships);
assert.equal(changed.profile.choices["bscsc-arts"], "ART1301");
result = await advise(
  changed,
  "direction",
  "Remove the minor and second specialization; keep Computer Systems.",
  async () => response(direction({ ...academic, secondTrack: "", minor: "" })),
);
acceptAdvice(changed, "direction", result);
assert.equal(changed.profile.minor, "");
assert.equal(changed.profile.secondTrack, "");
assert.equal(changed.profile.track, "CSYS");
assert.ok(result.update.changes.some((s) => s.includes("Removed")));
await assert.rejects(
  advise(baseJourney, "direction", "Change my specialization.", async () =>
    response(
      direction({ program: "BSCSC", track: "SE", secondTrack: "", minor: "" }),
    ),
  ),
  /No academic field changed/,
);

// Previously manual choices can be redistributed atomically between existing slots.
const change = {
  track: "SE",
  secondTrack: "",
  minor: "",
  pace: "balanced",
  regularCourses: 5,
  summerCourses: 2,
  summers: true,
  choices: [
    {
      requirementId: "bscsc-free-1",
      courseCode: "ACC2301",
      reason: "Swap existing assignments.",
    },
    {
      requirementId: "bscsc-free-2",
      courseCode: "MTH2304",
      reason: "Swap existing assignments.",
    },
  ],
  clearChoices: [],
  moves: [],
  termLoads: [],
  unavailable: [],
};
result = await advise(
  baseJourney,
  "courses",
  "Swap ACC2301 and MTH2304 between my two free elective slots. Keep everything else.",
  async (_, init) => {
    const c = JSON.parse(JSON.parse(init.body).input);
    assert.ok(c.currentCourses.length);
    return response({
      kind: "propose",
      questions: [],
      change,
      intent: "update",
      answer: "",
      update,
    });
  },
  base,
);
assert.equal(result.choices["bscsc-free-1"], "ACC2301");
assert.equal(result.choices["bscsc-free-2"], "MTH2304");
assert.equal(result.choices["bscsc-arts"], "ART1301");
const courseJourney = structuredClone(baseJourney);
acceptAdvice(courseJourney, "courses", result, {
  plan: base,
  currentTerm: term,
});
const coursePlan = buildProposal(courseJourney);
assert.equal(coursePlan.courses.length, base.courses.length);
assert.equal(coursePlan.profile.choices["bscsc-free-1"], "ACC2301");
assert.deepEqual(coursePlan.targets, base.targets);
const cleared = await advise(
  courseJourney,
  "courses",
  "Leave my arts elective open; keep the requirement in my degree.",
  async () =>
    response({
      kind: "propose",
      questions: [],
      change: { ...change, choices: [], clearChoices: ["bscsc-arts"] },
      intent: "update",
      answer: "",
      update,
    }),
  coursePlan,
);
assert.equal(cleared.choices["bscsc-arts"], undefined);
assert.match(cleared.update.summary, /Left.*slot open/);
assert.ok(cleared.openItems.some((x) => x.requirementId === "bscsc-arts"));
await assert.rejects(
  advise(
    baseJourney,
    "courses",
    "Replace the required programming course with an elective.",
    async () =>
      response({
        kind: "propose",
        questions: [],
        change: {
          ...change,
          choices: [
            {
              requirementId: "csc1401",
              courseCode: "ACC2301",
              reason: "Invalid fixed-course replacement.",
            },
          ],
        },
        intent: "update",
        answer: "",
        update,
      }),
    base,
  ),
  /verified equivalent/,
);

const makeTargets = (context, order = false) =>
  Object.fromEntries(
    ["internships", "exchanges"].map((type) => {
      const pool =
          type === "internships"
            ? context.companies
            : context.exchangeDestinations,
        keep = context.opportunityPolicy.partialEdits[type].keepIds,
        old = context.currentRecommendation[type] || [],
        list = context.opportunityPolicy.preserveTypes.includes(type)
          ? old
          : order && type === "internships"
            ? [pool[1], pool[0], ...pool.slice(2, 5)]
            : [
                ...keep.map((id) => pool.find((t) => t.id === id)),
                ...pool.filter((t) => !keep.includes(t.id)),
              ].slice(0, 5);
      const item = (t) => ({
        id: t.id,
        reason: "A relevant option.",
        tierReason: "",
        industryReason: "",
        answerIds: ["ambitions"],
        evidenceIds: [],
      });
      return [
        type,
        {
          reach: list.slice(0, 3).map(item),
          target: [item(list[3])],
          safety: [item(list[4])],
        },
      ];
    }),
  );
result = await advise(
  baseJourney,
  "targets",
  "Change companies only. Preserve exchange destinations. Keep the first two companies and replace the others.",
  async (_, init) => {
    const context = JSON.parse(JSON.parse(init.body).input);
    return response({
      summary: "Updated targets.",
      ...makeTargets(context),
      intent: "update",
      answer: "",
      update,
    });
  },
);
assert.deepEqual(
  result.internships.slice(0, 2).map((t) => [t.id, t.reason, t.tier]),
  base.targets.internships.slice(0, 2).map((t) => [t.id, t.reason, t.tier]),
);
assert.ok(
  result.internships
    .slice(2)
    .every((t) => !base.targets.internships.some((x) => x.id === t.id)),
);
assert.deepEqual(
  result.exchanges.map((t) => [t.id, t.reason, t.tier, t.scheme]),
  base.targets.exchanges.map((t) => [t.id, t.reason, t.tier, t.scheme]),
);
assert.equal(
  opportunityEdits(
    "Replace only " + base.targets.internships[0].name + " in my company list.",
    { internships: base.targets.internships },
    ["internships"],
  ).internships.keepIds.length,
  4,
);
result = await advise(
  baseJourney,
  "targets",
  "Reorder companies; swap the first two reach recommendations. Preserve exchange destinations.",
  async (_, init) =>
    response({
      summary: "Reordered.",
      ...makeTargets(JSON.parse(JSON.parse(init.body).input), true),
      intent: "update",
      answer: "",
      update,
    }),
);
assert.equal(result.internships[0].id, base.targets.internships[1].id);
assert.match(result.update.summary, /Reordered/);
const named = availableTargets("internships", base.profile).at(-1);
result = await advise(
  baseJourney,
  "targets",
  "Change companies only. Preserve exchanges. Recommend fresh companies and include " +
    named.name +
    ".",
  async (_, init) =>
    response({
      summary: "Included the named company.",
      ...makeTargets(JSON.parse(JSON.parse(init.body).input)),
      intent: "update",
      answer: "",
      update,
    }),
);
assert.ok(
  result.internships.some((t) => t.id === named.id),
  "A named supported organization must survive candidate ranking",
);
const ambiguous = await advise(
  baseJourney,
  "courses",
  "Replace this course with the other one.",
  async () =>
    response({
      intent: "clarify",
      answer: "Which course and replacement do you mean?",
    }),
  base,
);
assert.equal(ambiguous.kind, "clarify");
assert.ok(ambiguous.questions[0].includes("Which course"));
const dated = planningWorkspace({
  studentContext: {
    route: "admitted",
    degreeIntent: "keep",
    currentDegree: "BSCSC",
    currentTerm: term,
    studyStartYear: 2026,
    records: [],
  },
});
dated.journey.programChosen = true;
dated.journey.profile = structuredClone(base.profile);
dated.journey.questionnaire = q;
dated.journey.details = structuredClone(baseJourney.details);
const datedBase = buildStudentPlan(dated.journey),
  dateChange = { ...change, choices: [], startYear: 2027, lc: 1 };
const dateResult = await advise(
  dated.journey,
  "pace",
  "Start my degree in Fall 2027 and reserve one Language Center semester first.",
  async () =>
    response({
      kind: "propose",
      questions: [],
      change: dateChange,
      intent: "update",
      answer: "",
      update,
    }),
  datedBase,
);
acceptAdvice(dated.journey, "pace", dateResult, {
  plan: datedBase,
  currentTerm: term,
});
const future = buildProposal(dated.journey);
assert.equal(future.profile.startYear, 2027);
assert.equal(future.terms[0].id, "Fall-2027");
assert.equal(future.terms[0].lc, true);
assert.equal(dated.journey.studentContext.studyStartYear, 2027);
validateSavedWorkspace({
  ...emptyWorkspace(),
  phase: "draft",
  journey: dated.journey,
  draftPlan: future,
});
const protectedBase = structuredClone(base);
protectedBase.tracking.csc1401 = { status: "completed" };
assert.throws(
  () => proposeReplan(protectedBase, { startYear: 2027 }, term),
  /recorded university work/,
);

// Manual progress may advance beyond the original onboarding semester. A global
// edit must infer that study boundary before normalizing the retained records.
for (const status of ["in-progress", "completed"]) {
  const progressed = structuredClone(base),
    later = "Spring-2028",
    course = progressed.courses.find((c) => c.code === "CSC1401");
  progressed.studentContext = {
    route: "admitted",
    degreeIntent: "keep",
    currentDegree: "BSCSC",
    currentTerm: term,
    studyStartYear: 2026,
    records: [],
  };
  for (const t of progressed.terms)
    t.courses = t.courses.filter((id) => id !== course.id);
  progressed.terms.find((t) => t.id === later).courses.push(course.id);
  progressed.tracking[course.id] = { status, note: "Retain manual progress" };
  const before = JSON.stringify(progressed),
    edit = await editRoadmap(
      progressed,
      {
        kind: "journey",
        sections: ["companies"],
        rebuild: false,
        instructions: {
          direction: "",
          courses: "",
          companies: "Keep these companies.",
          exchanges: "",
          semesters: "",
        },
      },
      "Keep these companies.",
      async (stage, j, plan, currentTerm) => {
        assert.equal(stage, "targets");
        assert.equal(currentTerm, later);
        return {
          ...baseJourney.details,
          summary: "Kept the requested companies.",
          update,
        };
      },
    );
  assert.equal(edit.journey.studentContext.currentTerm, later);
  assert.equal(
    edit.journey.studentContext.records.find((r) => r.courseCode === "CSC1401")
      .status,
    status,
  );
  assert.equal(
    JSON.stringify(edit.candidate.terms),
    JSON.stringify(progressed.terms),
  );
  assert.equal(
    edit.candidate.tracking[course.id].note,
    "Retain manual progress",
  );
  assert.equal(JSON.stringify(progressed), before);
  validateSavedWorkspace({
    ...emptyWorkspace(),
    phase: "draft",
    journey: edit.journey,
    draftPlan: edit.candidate,
  });
}

// Full rebuild with completed and current study, routed as a single five-call transaction.
const seed = planningWorkspace({
  studentContext: {
    route: "continuing",
    degreeIntent: "keep",
    currentDegree: "BSCSC",
    currentTerm: term,
    studyStartYear: 2026,
    records: [
      {
        courseCode: "CSC1401",
        status: "completed",
        termId: "prior",
        grade: "A",
        note: "PRIVATE-STUDY-NOTE",
      },
      {
        courseCode: "CSC2302",
        status: "in-progress",
        termId: term,
        note: "PRIVATE-CURRENT-NOTE",
      },
    ],
  },
});
seed.journey.programChosen = true;
seed.journey.questionnaire = q;
seed.journey.profile = suggestChoices(seed.journey).profile;
seed.journey.details = {
  ...baseJourney.details,
  choices: seed.journey.profile.choices,
};
const previous = buildStudentPlan(seed.journey);
previous.finalizedAt = new Date().toISOString();
const route = {
  kind: "journey",
  startStep: 2,
  summary: "Rebuild the requested areas.",
  questions: [],
  sections: ["direction", "courses", "companies", "exchanges", "semesters"],
  rebuild: true,
  instructions: {
    direction:
      "Switch to BBA Finance with the Computer Science minor. Keep my recorded study.",
    courses:
      "Choose a coherent source-supported distribution for finance and computing.",
    companies: "Recommend new Moroccan finance companies.",
    exchanges: "Recommend compatible exchange destinations.",
    semesters:
      "Use six courses in regular semesters, two in summer, and four in Fall 2027.",
  },
};
let failPace = false;
const stages = [];
const provider = async (url, init) => {
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.ok(!init.body.includes("PRIVATE-"));
  const body = JSON.parse(init.body),
    c = JSON.parse(body.input),
    stage = body.text.format.name.replace("goplan_", "");
  stages.push(stage);
  if (stage === "change") {
    assert.ok(body.text.format.schema.properties.sections);
    return response({ ...route, update });
  }
  if (stage === "direction") {
    const r = direction({
      program: "BBA",
      track: "FIN",
      secondTrack: "",
      minor: "computer-science",
    });
    if (c.request.profile.program === "BBA")
      r.update = {
        ...update,
        limitations: [
          "The requested academic combination is already selected.",
        ],
      };
    return response(r);
  }
  if (stage === "courses") {
    const j = newJourney();
    j.profile = normalizeProfile({
      ...c.request.profile,
      priorCodes: ["CSC1401"],
    });
    const proposed = suggestChoices(j).profile.choices;
    if (c.plan) {
      const choices = Object.entries(proposed)
        .filter(
          ([id, code]) =>
            c.requirements.some(
              (r) => r.id === id && r.options.includes(code),
            ) && j.profile.choices[id] !== code,
        )
        .map(([requirementId, courseCode]) => ({
          requirementId,
          courseCode,
          reason: "Coherent finance/computing choice.",
        }));
      return response({
        kind: "propose",
        questions: [],
        change: {
          ...change,
          track: "FIN",
          minor: "computer-science",
          choices,
          clearChoices: [],
        },
        intent: "update",
        answer: "",
        update: choices.length
          ? update
          : {
              ...update,
              limitations: [
                "The requested course assignments already match this degree.",
              ],
            },
      });
    }
    const allowed = new Set(
      body.text.format.schema.properties.choices.items.properties?.requirementId
        ?.enum || [],
    );
    return response({
      summary: "Rebuilt courses.",
      choices: Object.entries(proposed)
        .filter(([id]) => allowed.has(id))
        .map(([requirementId, courseCode]) => ({
          requirementId,
          courseCode,
          reason: "Coherent choice.",
        })),
      openItems: [],
      intent: "update",
      answer: "",
      update,
    });
  }
  if (stage === "targets")
    return response({
      summary: "New compatible targets.",
      ...makeTargets(c),
      intent: "update",
      answer: "",
      update,
    });
  if (stage === "pace") {
    if (failPace) return response({ invalid: true });
    assert.equal(c.plan.profile.program, "BBA");
    return response({
      kind: "propose",
      questions: [],
      change: {
        ...change,
        track: "FIN",
        minor: "computer-science",
        regularCourses: 6,
        pace: "accelerated",
        choices: [],
        termLoads: [{ termId: "Fall-2027", courseCount: 4 }],
      },
      intent: "update",
      answer: "",
      update,
    });
  }
  throw Error("Unexpected stage " + stage);
};
const DB = localDatabase(":memory:"),
  uid = "all-structural-agents",
  session = await testSession(DB, uid),
  originalFetch = globalThis.fetch,
  OriginalForm = globalThis.FormData,
  BASE = "https://planwithgoplan.com";
try {
  let state = {
      ...emptyWorkspace(),
      phase: "saved",
      plan: previous,
      journey: newJourney(previous),
    },
    runtime = {};
  const owner = await serviceEntitlement(DB, uid);
  await DB.prepare(
    "UPDATE service_entitlements SET step=5,saved=1,initial_mask=31 WHERE id=?",
  )
    .bind(owner.id)
    .run();
  globalThis.FormData = class {
    constructor(form) {
      this.form = form;
    }
    get(k) {
      return this.form.values[k];
    }
  };
  globalThis.fetch = async (url, init = {}) => {
    assert.ok(String(url).startsWith("/api/"));
    return handleApi(
      new Request(BASE + url, {
        ...init,
        headers: {
          Origin: BASE,
          ...session,
          "Content-Type": "application/json",
          ...init.headers,
        },
      }),
      { ...env, DB },
      { fetcher: provider },
    );
  };
  const h = {
    runtime,
    read: () => state,
    account: () => ({ firstName: "Synthetic" }),
    render() {},
    changed() {},
    persist() {},
    notify() {},
    modal() {},
    head: () => "",
    close() {},
    getAdvice() {
      throw Error("Legacy single-route path was used.");
    },
  };
  const controller = createDashboardController(h);
  await controller.loadService();
  const untouched = JSON.stringify(state.plan);
  await controller.submit({
    id: "dashboard-command-form",
    values: {
      request:
        "Rebuild my roadmap: switch to BBA Finance and a Computer Science minor, redistribute courses, recommend new companies and exchanges, six regular courses, two summer, four courses in Fall 2027.",
    },
  });
  assert.equal(runtime.aiError, "", runtime.aiError);
  assert.equal(state.phase, "draft");
  assert.equal(state.draftPlan.profile.program, "BBA");
  assert.equal(state.draftPlan.profile.track, "FIN");
  assert.equal(state.draftPlan.profile.minor, "computer-science");
  assert.equal(state.draftPlan.profile.regularCourses, 6);
  assert.equal(state.draftPlan.profile.summerCourses, 2);
  assert.equal(
    JSON.stringify(state.plan),
    untouched,
    "The saved plan stays intact until Save",
  );
  assert.deepEqual(stages, [
    "change",
    "direction",
    "courses",
    "targets",
    "pace",
  ]);
  assert.equal(runtime.service.globalRemaining, 4);
  const records = state.draftPlan.academicRecord;
  assert.ok(
    records.some(
      (r) =>
        r.courseCode === "CSC1401" &&
        r.status === "completed" &&
        r.note === "PRIVATE-STUDY-NOTE",
    ),
  );
  assert.ok(
    records.some(
      (r) =>
        r.courseCode === "CSC2302" &&
        r.status === "in-progress" &&
        r.termId === term,
    ),
  );
  assert.ok(
    state.draftPlan.targets.exchanges.every((t) =>
      availableTargets("exchanges", state.draftPlan.profile).some(
        (x) => x.id === t.id,
      ),
    ),
  );
  assert.ok(state.journey.lastUpdates.global.changes.length);
  validateSavedWorkspace(JSON.parse(JSON.stringify(state)));
  const profileReply = await globalThis.fetch("/api/account/profile", {
    method: "POST",
    body: JSON.stringify({
      firstName: "Synthetic",
      lastName: "Student",
      consentCloud: true,
    }),
  });
  assert.equal(profileReply.status, 200, await profileReply.text());
  const workspaceId = crypto.randomUUID();
  let reply = await globalThis.fetch("/api/account/workspaces/" + workspaceId, {
    method: "PUT",
    body: JSON.stringify({ revision: 0, state }),
  });
  assert.equal(reply.status, 200, await reply.text());
  reply = await globalThis.fetch("/api/account/workspaces/" + workspaceId);
  assert.deepEqual(
    (await reply.json()).state.draftPlan.terms,
    state.draftPlan.terms,
  );
  const beforeFailure = JSON.stringify(state);
  failPace = true;
  stages.length = 0;
  await controller.submit({
    id: "dashboard-command-form",
    values: {
      request:
        "Rebuild all these sections again with the same new degree and a revised semester plan.",
    },
  });
  assert.ok(runtime.aiError);
  assert.ok(
    stages.includes("pace"),
    "The failure must occur after earlier specialist edits",
  );
  assert.equal(
    JSON.stringify(state),
    beforeFailure,
    "A late specialist failure must roll back the whole multi-section edit",
  );
  assert.equal(
    allowanceView(await serviceEntitlement(DB, uid)).globalRemaining,
    3,
  );
} finally {
  globalThis.fetch = originalFetch;
  globalThis.FormData = OriginalForm;
  DB.close();
}
console.log(
  "Passed structural Direction, atomic Courses redistribution/clearing, partial and reordered Opportunities, full five-call global degree rebuild, protected study, concise actual changes, cloud persistence and transaction rollback. Synthetic providers and isolated storage only.",
);
