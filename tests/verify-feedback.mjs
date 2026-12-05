import { serviceFixture } from "../tests/service-fixture.mjs";
import { openaiFixture } from "../tests/openai-fixture.mjs";
import assert from "node:assert/strict";
import { localDatabase } from "../server/local-db.mjs";
import { handleApi } from "../server/api.mjs";
import { testSession } from "../tests/session-fixture.mjs";
import {
  submitFeedback,
  readFeedback,
  reviewFeedback,
  approvedCorrections,
  withdrawFeedback,
  purgeExpired,
} from "../server/feedback.mjs";
import { newJourney } from "../src/guidance.js";
const DB = localDatabase(":memory:"),
  env = {
    GOPLAN_TOKEN_COUNTER: async () => 8000,
    DB,
    AI_ACCESS_CODE: "test-demo",
    FEEDBACK_REVIEW_KEY: "test-reviewer",
    OPENAI_API_KEY: "fixture",
    OPENAI_WEB_RESEARCH: "off",
  };
const report = (overrides) => ({
  id: crypto.randomUUID(),
  receiptToken: "a".repeat(64),
  category: "program",
  stage: "courses",
  issue: "The minor appears to be missing a fifth requirement.",
  expected: "Check every required minor slot.",
  evidence: "The supplied academic catalogue.",
  academic: {
    program: "BSCSC",
    track: "SE",
    secondTrack: "",
    minor: "mathematics",
    name: "PRIVATE NAME",
    gpa: 3.1,
  },
  consentShare: true,
  consentImprove: false,
  grades: "PRIVATE GRADES",
  questionnaire: "PRIVATE GOALS",
  ...overrides,
});
const feedbackSession = await testSession(DB, "feedback-student"),
  localFeedbackCookie = feedbackSession.Cookie.replace(
    "__Host-goplan-session",
    "goplan-local-session",
  );
const call = (path, data, extra = {}, config = env) =>
  handleApi(
    new Request("http://127.0.0.1:4317" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GoPlan-Access": "test-demo",
        "X-GoPlan-Session": "feedback-test-session",
        ...extra,
      },
      body: JSON.stringify(data),
    }),
    config,
  );
const data = report();
let r = await call("/api/feedback", data, { "X-GoPlan-Access": "bad" });
assert.equal(r.status, 410);
assert.equal((await r.json()).code, "FEATURE_REMOVED");
r = await call("/api/feedback", data, { Origin: "https://evil.example" });
assert.equal(r.status, 403);
r = await call("/api/feedback", report({ consentShare: false }));
assert.equal(r.status, 410);
const concurrent = report();
const duplicates = await Promise.all(
  Array.from({ length: 4 }, () =>
    submitFeedback(concurrent, env, "concurrent-session"),
  ),
);
assert.equal(new Set(duplicates.map((x) => x.id)).size, 1);
await withdrawFeedback(concurrent, env);
const first = await submitFeedback(data, env, "session-1");
assert.equal(first.status, "pending");
assert.equal(first.learning, "not-applied");
assert.deepEqual(
  await submitFeedback(data, env, "session-1"),
  first,
  "A retried submission is idempotent",
);
await assert.rejects(
  () =>
    submitFeedback(
      { ...data, issue: "Changed the report under the same receipt." },
      env,
      "session-1",
    ),
  (e) => e.status === 409,
);
const stored = await DB.prepare(
  "SELECT payload,receipt_hash FROM feedback_reports WHERE id=?",
)
  .bind(data.id)
  .first();
assert.ok(!stored.payload.includes("PRIVATE"));
assert.notEqual(stored.receipt_hash, data.receiptToken);
await assert.rejects(
  () => readFeedback({ ...data, receiptToken: "b".repeat(64) }, env),
  (e) => e.status === 404,
);
assert.equal(
  (await call("/api/review/list", {})).status,
  410,
  "The retired review route is unavailable",
);
assert.equal(
  (
    await call(
      "/api/review/list",
      {},
      { Authorization: "Bearer test-reviewer" },
    )
  ).status,
  410,
);
assert.equal(
  (await approvedCorrections(env)).length,
  0,
  "Unreviewed reports never become shared guidance",
);
const decision = {
  id: data.id,
  status: "confirmed",
  reviewer: "Demo academic reviewer",
  note: "Checked the source and confirmed the missing requirement.",
  correction:
    "The plan must keep every required minor slot, including a course requiring individual approval.",
  source: { url: "https://aui.ma/" },
  evidenceChecked: true,
};
await assert.rejects(() =>
  reviewFeedback({ ...decision, evidenceChecked: false }, env),
);
await assert.rejects(() =>
  reviewFeedback(
    { ...decision, source: { url: "https://aui.ma.evil.example/" } },
    env,
  ),
);
await reviewFeedback(decision, env);
assert.equal(
  (await approvedCorrections(env)).length,
  0,
  "Review-only consent does not authorize shared learning",
);
const shared = report({ consentImprove: true });
await submitFeedback(shared, env, "session-2");
await reviewFeedback({ ...decision, id: shared.id }, env);
let corrections = await approvedCorrections(env);
assert.equal(corrections.length, 1);
assert.ok(
  !JSON.stringify(corrections).includes(shared.issue),
  "Only the reviewed correction, not the raw complaint, enters guidance",
);
let calls = 0;
const j = newJourney();
j.programChosen = true;
j.profile.program = "BSCSC";
const fetcher = async (_, init) => {
  calls++;
  const body = JSON.parse(init.body),
    context = JSON.parse(body.input);
  assert.equal(context.reviewedCorrections.length, 1);
  assert.ok(context.correctionPolicy.includes("unverified"));
  assert.ok(!init.body.includes("PRIVATE"));
  return openaiFixture({
    status: "completed",
    output: [
      {
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              answer:
                "A reviewed correction confirms every required minor slot must be checked.",
              update: {
                summary: "Explained the requirement.",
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
const licensedActions = await serviceFixture(DB, "feedback-student");
const query = {
  ...j,
  serviceAction: licensedActions[0],
  stage: "question",
  question: "Does every minor slot need to be satisfied?",
};
let answer = await handleApi(
  new Request("http://127.0.0.1:4317/api/advice", {
    method: "POST",
    headers: {
      Origin: "http://127.0.0.1:4317",
      Cookie: localFeedbackCookie,
      "Content-Type": "application/json",
      "X-GoPlan-Session": "correction-advice-session",
    },
    body: JSON.stringify(query),
  }),
  env,
  { fetcher },
);
assert.equal(answer.status, 200);
assert.equal(calls, 1);
await withdrawFeedback(shared, env);
assert.equal((await approvedCorrections(env)).length, 0);
assert.equal(
  (
    await DB.prepare(
      "SELECT COUNT(*) AS n FROM feedback_reviews WHERE report_id=?",
    )
      .bind(shared.id)
      .first()
  ).n,
  0,
);
const withoutCorrection = async (_, init) => {
  calls++;
  assert.equal(
    JSON.parse(JSON.parse(init.body).input).reviewedCorrections.length,
    0,
  );
  return openaiFixture({
    status: "completed",
    output: [
      {
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              answer: "Check all minor requirements with your adviser.",
              update: {
                summary: "Explained the requirements.",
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
query.serviceAction = licensedActions[1];
answer = await handleApi(
  new Request("http://127.0.0.1:4317/api/advice", {
    method: "POST",
    headers: {
      Origin: "http://127.0.0.1:4317",
      Cookie: localFeedbackCookie,
      "Content-Type": "application/json",
      "X-GoPlan-Session": "correction-advice-session",
    },
    body: JSON.stringify(query),
  }),
  env,
  { fetcher: withoutCorrection },
);
assert.equal(answer.status, 200);
assert.equal(
  calls,
  2,
  "Withdrawal invalidates cached advice containing that correction",
);
await assert.rejects(
  () => readFeedback(shared, env),
  (e) => e.status === 404,
);
const expired = report({ consentImprove: true });
const past = Date.now() - 91 * 86400000;
await submitFeedback(expired, env, "old-session", past);
await reviewFeedback({ ...decision, id: expired.id }, env, past);
assert.equal((await approvedCorrections(env)).length, 0);
await purgeExpired(DB);
assert.equal(
  await DB.prepare("SELECT id FROM feedback_reports WHERE id=?")
    .bind(expired.id)
    .first(),
  null,
);
const bad = await call("/api/feedback", report(), {}, { ...env, DB: null });
assert.equal(bad.status, 410);
for (let i = 0; i < 8; i++) await submitFeedback(report(), env, "limited");
await assert.rejects(
  () => submitFeedback(report(), env, "limited"),
  (e) => e.status === 429,
);
assert.equal(
  (
    await call(
      "/api/review/decision",
      { ...decision, status: "dismissed" },
      { Authorization: "Bearer test-reviewer" },
    )
  ).status,
  410,
);
DB.close();
console.log(
  "Passed consent, privacy allowlists, receipt isolation, reviewer authorization, verified-only guidance, withdrawal/cache invalidation, expiry, rate bounds and storage-failure feedback. No live AI calls.",
);
