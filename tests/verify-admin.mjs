import { testSession } from "../tests/session-fixture.mjs";
import assert from "node:assert/strict";
import { handleApi } from "../server/api.mjs";
import { ownerIdentity, adminPageGate } from "../server/admin-auth.mjs";
import { localDatabase } from "../server/local-db.mjs";
import { submitFeedback } from "../server/feedback.mjs";
import { recordUsage } from "../server/analytics.mjs";
const base = "https://planwithgoplan.com",
  DB = localDatabase(":memory:"),
  env = {
    DB,
    ANALYTICS_ENABLED: "true",
    AI_ACCESS_CODE: "demo",
    FEEDBACK_REVIEW_KEY: "private",
    ADMIN_EMAILS: "owner@example.com",
  };
const owner = await testSession(DB, "owner", "owner@example.com");
const student = await testSession(DB, "student");
const req = (path, headers = {}, body) =>
  new Request(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      ...headers,
      ...(body ? { "Content-Type": "application/json", Origin: base } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
for (const headers of [
  {},
  { "X-GoPlan-Access": "demo" },
  student,
  { "oai-authenticated-user-email": "owner@example.com" },
])
  for (const path of ["/api/admin/analytics", "/api/admin/reports"])
    assert.equal((await handleApi(req(path, headers), env)).status, 401);
assert.equal(
  (await handleApi(req("/api/admin/analytics", owner), env)).status,
  200,
);
assert.equal(
  (await handleApi(req("/api/admin/reports", owner), env)).status,
  410,
);
assert.equal(
  await ownerIdentity(
    new Request("http://localhost:4317/admin", { headers: owner }),
    env,
  ),
  null,
);
assert.equal(
  (
    await handleApi(
      new Request("http://localhost:4317/api/admin/reports", {
        headers: owner,
      }),
      env,
    )
  ).status,
  401,
);
assert.equal(
  (
    await handleApi(
      req("/api/admin/analytics", { ...owner, Origin: "https://evil.example" }),
      env,
    )
  ).status,
  403,
);
assert.equal(await adminPageGate(req("/admin", owner), env), null);
assert.ok(
  (await (await adminPageGate(req("/admin"), env)).text()).includes(
    "/signin.html",
  ),
);
const report = await submitFeedback(
  {
    id: crypto.randomUUID(),
    receiptToken: "a".repeat(64),
    consentShare: true,
    consentImprove: false,
    category: "policy",
    stage: "courses",
    issue: "A requirement seems to be missing from the plan.",
    expected: "Check requirements.",
    evidence: "Needs verification.",
    academic: { program: "BSCSC" },
  },
  env,
  "test-session",
);
const review = {
  id: report.id,
  status: "needs-information",
  note: "Please provide the relevant official program sheet.",
  reviewer: "FORGED REVIEWER",
};
for (const status of ["needs-information", "confirmed", "dismissed"]) {
  const response = await handleApi(
    req("/api/admin/review", owner, { ...review, status }),
    env,
  );
  assert.equal(response.status, 410);
  assert.equal((await response.json()).code, "FEATURE_REMOVED");
}
assert.equal(
  (await DB.prepare("SELECT COUNT(*) AS n FROM feedback_reviews").first()).n,
  0,
  "Retired routes cannot write reviews",
);
assert.equal(
  (
    await DB.prepare("SELECT status FROM feedback_reports WHERE id=?")
      .bind(report.id)
      .first()
  ).status,
  "pending",
  "Earlier private data is preserved",
);
assert.equal(
  (
    await handleApi(
      req("/api/admin/analytics", { Authorization: "Bearer private" }),
      env,
    )
  ).status,
  200,
);
await recordUsage(env, { stage: "direction", channel: "web" });
await recordUsage(env, { stage: "courses", channel: "android" });
assert.equal((await handleApi(req("/api/admin/export"), env)).status, 401);
let exported = await handleApi(
  req("/api/admin/export?channel=web&format=csv", owner),
  env,
);
assert.equal(exported.status, 200);
assert.match(
  exported.headers.get("Content-Disposition"),
  /^attachment; filename="GoPlan-/,
);
assert.match(exported.headers.get("Cache-Control"), /no-store/);
const csv = await exported.text();
assert.ok(csv.includes('"web"'));
assert.ok(!csv.includes('"android"'));
assert.ok(!csv.includes("Student report"));
exported = await handleApi(
  req("/api/admin/export?channel=android&format=json", owner),
  env,
);
assert.equal((await exported.json()).rows.length, 1);
assert.equal(
  (await handleApi(req("/api/admin/export?format=html", owner), env)).status,
  400,
);
assert.equal(
  (
    await handleApi(
      req("/api/admin/reports", { Authorization: "Bearer metrics" }),
      { ...env, ANALYTICS_ADMIN_KEY: "metrics" },
    )
  ).status,
  403,
);
DB.close();
console.log(
  "Owner dashboard: anonymous/tester/non-owner denied, owner and operator allowed, local header spoof blocked, CSRF blocked, retired reporting routes and historical-data preservation passed.",
);
