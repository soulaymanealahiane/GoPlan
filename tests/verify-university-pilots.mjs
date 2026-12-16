import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { localDatabase } from "../server/local-db.mjs";
import { authEndpoint, accountIdentity } from "../server/auth.mjs";
import { handleApi } from "../server/api.mjs";
import {
  parseRoster,
  replaceRoster,
  appendRoster,
  emailAllowed,
  rosterSummary,
} from "../server/university-access.mjs";
import {
  serviceEntitlement,
  beginServiceAction,
  allowanceView,
} from "../server/service-allowance.mjs";
import { testSession } from "../tests/session-fixture.mjs";
import { planningWorkspace } from "../src/student-context.js";
import { updateStudyReview } from "../src/study-review.js";
import { buildProposal } from "../src/workspace-flow.js";
import { newJourney, validateSavedWorkspace } from "../src/guidance.js";
import { journeyView } from "../src/journey-view.js";
import { hash } from "../server/feedback.mjs";
const DB = localDatabase(":memory:"),
  base = "https://planwithgoplan.com",
  env = {
    DB,
    GOPLAN_ROSTER_HMAC_KEY: "fixture-only".repeat(4),
    GOPLAN_ACCESS_MODE: "roster",
    GOPLAN_UNIVERSITY_ID: "synthetic-aui",
    GOPLAN_EMAIL_DOMAINS: "students.example.edu",
    ADMIN_EMAILS: "owner@example.com",
    SUPABASE_URL: "https://fixture.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "fixture-key",
    AI_ACCESS_CODE: "fixture-demo",
    OPENAI_API_KEY: "fixture-key",
  };
const post = (path, body, extra = {}) =>
  new Request(base + path, {
    method: "POST",
    headers: { Origin: base, "Content-Type": "application/json", ...extra },
    body: JSON.stringify(body),
  });
let calls = 0;
const options = {
  authFetcher: async () => {
    calls++;
    return Response.json({});
  },
};
assert.equal(
  (
    await authEndpoint(
      post("/api/auth/send", { email: "outsider@students.example.edu" }),
      env,
      options,
    )
  ).status,
  403,
);
assert.equal(calls, 0, "Ineligible emails must not reach the auth provider.");
await replaceRoster(
  "email\n Newcomer@students.example.edu \nnewcomer@students.example.edu",
  env,
);
assert.equal((await rosterSummary(env)).count, 1);
assert.equal(await emailAllowed("NEWCOMER@students.example.edu", env), true);
assert.equal(await emailAllowed("other@students.example.edu", env), false);
assert.equal(await emailAllowed("owner@example.com", env), true);
assert.equal(
  await emailAllowed("newcomer@students.example.edu", {
    ...env,
    GOPLAN_UNIVERSITY_ID: "other-campus",
  }),
  false,
  "University access must be isolated.",
);
const row = await DB.prepare("SELECT * FROM university_access").first();
assert.ok(!JSON.stringify(row).includes("newcomer"));
assert.match(row.email_hash, /^[a-f0-9]{64}$/);
assert.equal(
  (
    await authEndpoint(
      post("/api/auth/send", { email: "newcomer@students.example.edu" }),
      env,
      options,
    )
  ).status,
  200,
);
assert.equal(calls, 1);
const student = await testSession(
  DB,
  "student",
  "newcomer@students.example.edu",
);
assert.ok(await accountIdentity(new Request(base, { headers: student }), env));
await assert.rejects(replaceRoster("bad-email", env));
assert.equal(
  (await rosterSummary(env)).count,
  1,
  "Invalid import must preserve the previous list.",
);
assert.throws(
  () => parseRoster("outsider@gmail.com", env),
  /non-institutional/,
);
const used = await beginServiceAction(DB, "student", {
  id: crypto.randomUUID(),
  kind: "stage",
  step: 0,
});
assert.equal(used.allowance.stageChanges[0], 1);
let added = await appendRoster(
  "newcomer@students.example.edu\ncohort2@students.example.edu\ncohort2@students.example.edu",
  env,
);
assert.equal(added.added, 1);
assert.equal(added.count, 2);
assert.equal(added.submitted, 2);
assert.ok(
  await accountIdentity(new Request(base, { headers: student }), env),
  "Appending a cohort preserves existing sessions.",
);
assert.equal(
  allowanceView(await serviceEntitlement(DB, "student")).stageChanges[0],
  1,
  "Cohort imports cannot reset an existing allowance.",
);
assert.equal(
  (await appendRoster("cohort2@students.example.edu", env)).added,
  0,
  "Duplicate cohort uploads are idempotent.",
);
await Promise.all([
  appendRoster("cohort3@students.example.edu", env),
  appendRoster("cohort4@students.example.edu", env),
]);
assert.equal(
  (await rosterSummary(env)).count,
  4,
  "Concurrent cohort imports cannot lose existing access.",
);
await assert.rejects(appendRoster("bad-email", env));
assert.equal((await rosterSummary(env)).count, 4);
assert.equal(
  await emailAllowed("cohort2@students.example.edu", {
    ...env,
    GOPLAN_UNIVERSITY_ID: "other-campus",
  }),
  false,
);
await assert.rejects(
  appendRoster("cohort2@students.example.edu", {
    ...env,
    GOPLAN_UNIVERSITY_ID: "",
  }),
);
await replaceRoster("replacement@students.example.edu", env);
assert.equal(
  await accountIdentity(new Request(base, { headers: student }), env),
  null,
  "A removed student must lose existing session access.",
);
for (const action of ["send", "verify", "login", "password"])
  assert.equal(
    (
      await authEndpoint(
        post("/api/auth/" + action, {
          email: "newcomer@students.example.edu",
          code: "111111",
          password: "fixture only passphrase",
        }),
        env,
        options,
      )
    ).status,
    403,
  );
assert.equal(calls, 1);
let modelCalls = 0;
assert.equal(
  (
    await handleApi(
      post(
        "/api/advice",
        { stage: "setup" },
        { "X-GoPlan-Access": "fixture-demo" },
      ),
      env,
      {
        fetcher: async () => {
          modelCalls++;
          return Response.json({});
        },
      },
    )
  ).status,
  401,
);
assert.equal(modelCalls, 0, "The demo code must not bypass a roster.");
const closed = { ...env, GOPLAN_UNIVERSITY_ID: "" };
assert.equal(
  await emailAllowed("replacement@students.example.edu", closed),
  false,
);
const owner = await testSession(DB, "owner", "owner@example.com");
assert.equal(
  (await handleApi(new Request(base + "/api/admin/roster"), env)).status,
  401,
);
assert.equal(
  (
    await handleApi(
      new Request(base + "/api/admin/roster", { headers: owner }),
      env,
    )
  ).status,
  200,
);
const cohortRequest = (mode, headers = owner) =>
  new Request(base + "/api/admin/roster?mode=" + mode, {
    method: "POST",
    headers: { ...headers, Origin: base, "Content-Type": "text/plain" },
    body: "next-cohort@students.example.edu",
  });
assert.equal(
  (await handleApi(cohortRequest("append", student), env)).status,
  401,
  "Students cannot import cohorts.",
);
const cohortResult = await handleApi(cohortRequest("append"), env);
assert.equal(cohortResult.status, 200);
assert.equal((await cohortResult.json()).added, 1);
assert.equal(
  await emailAllowed("replacement@students.example.edu", env),
  true,
  "Admin append preserves earlier cohorts.",
);
assert.equal((await handleApi(cohortRequest("unknown"), env)).status, 400);
assert.equal(
  (
    await handleApi(
      new Request(base + "/api/admin/roster", {
        method: "POST",
        headers: {
          ...owner,
          Origin: "https://foreign.example",
          "Content-Type": "text/plain",
        },
        body: "replacement@students.example.edu",
      }),
      env,
    )
  ).status,
  403,
);
const inquiry = {
  name: "Synthetic Pilot Contact",
  email: "contact@university.example",
  university: "Synthetic University",
  message: "Please discuss a newcomer planning pilot.",
};
const result = await handleApi(post("/api/partnerships", inquiry), env, {
  clientAddress: "fixture",
});
assert.equal(result.status, 201);
assert.equal((await result.json()).reference.length, 8);
assert.equal(
  (await DB.prepare("SELECT name FROM partnership_inquiries").first()).name,
  inquiry.name,
);
assert.equal(
  (
    await handleApi(
      post("/api/partnerships", inquiry, { Origin: "https://foreign.example" }),
      env,
    )
  ).status,
  403,
);
assert.equal(
  (await handleApi(new Request(base + "/api/admin/partnerships"), env)).status,
  401,
);
const inquiries = await handleApi(
  new Request(base + "/api/admin/partnerships", { headers: owner }),
  env,
);
assert.equal(inquiries.status, 200);
assert.equal((await inquiries.json()).inquiries.length, 1);
for (let i = 0; i < 4; i++)
  assert.equal(
    (
      await handleApi(post("/api/partnerships", inquiry), env, {
        clientAddress: "fixture",
      })
    ).status,
    201,
  );
assert.equal(
  (
    await handleApi(post("/api/partnerships", inquiry), env, {
      clientAddress: "fixture",
    })
  ).status,
  429,
);
const j = planningWorkspace({
  studentContext: {
    route: "admitted",
    degreeIntent: "keep",
    currentDegree: "BSCSC",
    currentTerm: "Fall-2026",
    studyStartYear: 2026,
    records: [],
  },
}).journey;
j.profile.track = "SE";
j.step = 5;
updateStudyReview(j, "completed", "CSC1401, FRN3210");
assert.equal(j.studentContext.route, "continuing");
assert.deepEqual(j.profile.priorCodes, ["CSC1401", "FRN3210"]);
updateStudyReview(j, "current", "CSC2302");
const p = buildProposal(j);
assert.equal(
  p.tracking[p.courses.find((c) => c.code === "CSC1401").id].status,
  "completed",
);
assert.equal(
  p.tracking[p.courses.find((c) => c.code === "CSC2302").id].status,
  "in-progress",
);
assert.equal(
  p.terms.find((t) =>
    t.courses.includes(p.courses.find((c) => c.code === "CSC2302").id),
  ).id,
  "Fall-2026",
);
const before = JSON.stringify(j);
assert.throws(
  () => updateStudyReview(j, "completed", "FORGED"),
  /Unknown course/,
);
assert.equal(JSON.stringify(j), before);
assert.throws(
  () => updateStudyReview(j, "completed", "CSC2302"),
  /different recorded/,
);
assert.throws(
  () => updateStudyReview(j, "currentTerm", "Spring-2027"),
  /Keep the semester/,
);
const restored = validateSavedWorkspace({
  version: 3,
  phase: "saved",
  journey: newJourney(p),
  plan: p,
  draftPlan: null,
  history: [],
  updatedAt: new Date().toISOString(),
});
assert.deepEqual(
  restored.plan.studentContext.records,
  p.studentContext.records,
);
const html = journeyView({ journey: j }, { hasAccess: true });
assert.ok(html.includes('data-study="completed"'));
assert.ok(html.includes("Language Center semesters still needed"));
const landing = readFileSync("src/index.html", "utf8");
assert.match(landing, /<h1>A clear start<br><em>to university/);
assert.match(landing, /href="\/portal"/);
assert.ok(!landing.includes("Trusted by"), "No invented traction.");
DB.close();
console.log(
  "University pilots: roster isolation, hashing, fail-closed access, revoked sessions, auth-stage checks, owner permissions, protected inquiry storage, abuse limits, final-step progress preservation and invalid-record rejection passed. No live provider calls.",
);
