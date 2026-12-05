import assert from "node:assert/strict";
import { handleApi } from "../server/api.mjs";
import { localDatabase } from "../server/local-db.mjs";
import { testSession } from "../tests/session-fixture.mjs";
import {
  serviceEntitlement,
  beginServiceAction,
} from "../server/service-allowance.mjs";
import { emptyWorkspace } from "../src/guidance.js";
const DB = localDatabase(":memory:"),
  base = "https://planwithgoplan.com",
  env = { DB, ADMIN_EMAILS: "owner@example.invalid" },
  email = "tester@example.invalid";
const owner = await testSession(DB, "owner", "owner@example.invalid"),
  student = await testSession(DB, "tester", email),
  other = await testSession(DB, "other", "other@example.invalid");
const api = (path, body, headers = owner) =>
  handleApi(
    new Request(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        ...headers,
        ...(body ? { Origin: base, "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env,
  );
await api(
  "/api/account/profile",
  { firstName: "Test", lastName: "Student", consentCloud: true },
  student,
);
await api(
  "/api/account/profile",
  { firstName: "Other", lastName: "Student", consentCloud: true },
  other,
);
const oldId = crypto.randomUUID(),
  old = emptyWorkspace();
old.journey.questionnaire.ambitions = "Private previous test";
await DB.prepare(
  "INSERT INTO student_workspaces(user_id,id,title,phase,state,revision,updated_at) VALUES(?,?,?,?,?,4,?)",
)
  .bind(
    "tester",
    oldId,
    "Previous test",
    "journey",
    JSON.stringify(old),
    Date.now(),
  )
  .run();
await DB.prepare("UPDATE student_profiles SET active_workspace_id=? WHERE id=?")
  .bind(oldId, "tester")
  .run();
const e = await serviceEntitlement(DB, "tester");
await DB.prepare(
  "UPDATE service_entitlements SET step=5,saved=1,global_used=5,initial_mask=31,change0=2,change1=2,change2=2,change3=2,change4=2,workspace_id=? WHERE id=?",
)
  .bind(oldId, e.id)
  .run();
const action = crypto.randomUUID();
await DB.prepare(
  "INSERT INTO service_actions(id,owner,kind,step,max_calls,created_at) VALUES(?,?,'initial',0,1,?)",
)
  .bind(action, e.id, Date.now())
  .run();
await DB.prepare(
  "INSERT INTO service_calls(id,action_id,owner,state,response,status,created_at) VALUES(?,?,?,'finished',?,200,?)",
)
  .bind(
    action + ":call",
    action,
    e.id,
    JSON.stringify({ private: "old reply" }),
    Date.now(),
  )
  .run();
const request = { requestId: crypto.randomUUID(), email, confirm: email };
for (const headers of [
  {},
  student,
  other,
  { "oai-authenticated-user-email": "owner@example.invalid" },
])
  assert.equal(
    (await api("/api/admin/students/reset-test", request, headers)).status,
    401,
  );
assert.equal(
  (
    await api("/api/admin/students/reset-test", {
      ...request,
      confirm: "wrong",
    })
  ).status,
  400,
);
assert.equal(
  (
    await handleApi(
      new Request(base + "/api/admin/students/reset-test", {
        method: "POST",
        headers: { ...owner, "Content-Type": "application/json" },
        body: JSON.stringify(request),
      }),
      env,
    )
  ).status,
  403,
);
assert.equal(
  (
    await api("/api/admin/students/reset-test", {
      ...request,
      email: "missing@example.invalid",
      confirm: "missing@example.invalid",
    })
  ).status,
  404,
);
assert.equal(
  (
    await handleApi(
      new Request(base + "/api/admin/students/reset-test", {
        method: "POST",
        headers: { ...owner, Origin: base, "Content-Type": "application/json" },
        body: JSON.stringify(request),
      }),
      { ...env, GOPLAN_ACCESS_MODE: "roster" },
    )
  ).status,
  403,
);
await DB.prepare("UPDATE service_calls SET state='running' WHERE action_id=?")
  .bind(action)
  .run();
assert.equal(
  (await api("/api/admin/students/reset-test", request)).status,
  409,
);
await DB.prepare("UPDATE service_calls SET state='finished' WHERE action_id=?")
  .bind(action)
  .run();
const before = await serviceEntitlement(DB, "tester");
let response = await api("/api/admin/students/reset-test", request);
assert.equal(response.status, 200);
const reset = await response.json();
assert.equal(reset.allowance.step, 0);
assert.equal(reset.allowance.saved, false);
assert.equal(reset.allowance.initialMask, 0);
assert.deepEqual(reset.allowance.stageChanges, [2, 2, 2, 2, 2]);
assert.equal(reset.allowance.globalRemaining, 5);
let workspace = (
  await (await api("/api/account/workspaces", null, student)).json()
).workspaces;
assert.equal(workspace.length, 1);
assert.notEqual(workspace[0].id, oldId);
const freshId = workspace[0].id;
assert.equal(
  (await api("/api/account/workspaces/" + oldId, null, student)).status,
  404,
);
assert.equal(
  (
    await DB.prepare("SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id=?")
      .bind("tester")
      .first()
  ).n,
  1,
);
assert.equal(
  (
    await DB.prepare("SELECT COUNT(*) AS n FROM service_actions WHERE owner=?")
      .bind(e.id)
      .first()
  ).n,
  0,
);
const replay = await api("/api/admin/students/reset-test", request);
assert.equal((await replay.json()).allowance.workspaceId, freshId);
assert.equal(
  (await DB.prepare("SELECT COUNT(*) AS n FROM test_reset_archives").first()).n,
  1,
);
const list = await (await api("/api/admin/students")).json();
assert.equal(
  list.students.find((s) => s.email === email).lastResetId,
  reset.resetId,
);
assert.ok(!JSON.stringify(list).includes("Private previous test"));
const undos = await Promise.all([
  api("/api/admin/students/undo-reset", {
    resetId: reset.resetId,
    confirm: email,
  }),
  api("/api/admin/students/undo-reset", {
    resetId: reset.resetId,
    confirm: email,
  }),
]);
assert.deepEqual(undos.map((r) => r.status).sort(), [200, 409]);
assert.deepEqual(await serviceEntitlement(DB, "tester"), before);
assert.equal(
  (
    await DB.prepare(
      "SELECT state FROM student_workspaces WHERE user_id=? AND id=?",
    )
      .bind("tester", oldId)
      .first()
  ).state,
  JSON.stringify(old),
);
assert.equal(
  (
    await DB.prepare("SELECT COUNT(*) AS n FROM service_actions WHERE owner=?")
      .bind(e.id)
      .first()
  ).n,
  1,
);
const second = { ...request, requestId: crypto.randomUUID() },
  third = { ...request, requestId: crypto.randomUUID() };
const races = await Promise.all([
  api("/api/admin/students/reset-test", second),
  api("/api/admin/students/reset-test", third),
]);
assert.deepEqual(races.map((r) => r.status).sort(), [200, 409]);
const secondReset = await races.find((r) => r.status === 200).json();
await beginServiceAction(DB, "tester", {
  id: crypto.randomUUID(),
  kind: "initial",
  step: 0,
});
assert.equal(
  (
    await api("/api/admin/students/undo-reset", {
      resetId: secondReset.resetId,
      confirm: email,
    })
  ).status,
  409,
);
const badOldWrite = await handleApi(
  new Request(base + "/api/account/workspaces/" + oldId, {
    method: "PUT",
    headers: { ...student, Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ revision: 4, state: old }),
  }),
  env,
);
assert.equal(badOldWrite.status, 409);
assert.equal(
  (await (await api("/api/account/workspaces", null, other)).json()).workspaces
    .length,
  0,
);
let deleted = await handleApi(
  new Request(base + "/api/account", {
    method: "DELETE",
    headers: { ...student, Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ confirm: "DELETE MY GOPLAN DATA" }),
  }),
  env,
);
assert.equal(deleted.status, 200);
assert.equal(
  (
    await DB.prepare(
      "SELECT COUNT(*) AS n FROM test_reset_archives WHERE user_id=?",
    )
      .bind("tester")
      .first()
  ).n,
  0,
);
assert.equal(
  (
    await DB.prepare(
      "SELECT COUNT(*) AS n FROM student_workspaces WHERE user_id LIKE 'test-archive:%'",
    ).first()
  ).n,
  0,
);
DB.close();
console.log(
  "Demo reset: owner-only, CSRF, exact email, pilot exclusion, full 1/10/5 allowance, archived plan/receipts, unchanged login, idempotent retry, undo, stale-tab isolation, other-account isolation and privacy deletion passed. No provider calls.",
);
