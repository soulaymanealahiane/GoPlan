import { testSession } from "../tests/session-fixture.mjs";
import assert from "node:assert/strict";
import { handleApi } from "../server/api.mjs";
import { localDatabase } from "../server/local-db.mjs";
import { emptyWorkspace, makePlan, newJourney } from "../src/guidance.js";
const base = "https://planwithgoplan.com",
  DB = localDatabase(":memory:"),
  env = { DB, FEEDBACK_REVIEW_KEY: "owner-only", ANALYTICS_ENABLED: "true" },
  uid = "student-a",
  other = "student-b";
const sessions = {};
for (const user of [uid, other]) sessions[user] = await testSession(DB, user);
const request = (
  path,
  { user = uid, method = "GET", data, origin = base } = {},
) =>
  new Request(base + path, {
    method,
    headers: {
      ...(user ? sessions[user] : {}),
      ...(origin ? { Origin: origin } : {}),
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
const call = (path, options) => handleApi(request(path, options), env);
assert.deepEqual(await (await call("/api/account", { user: null })).json(), {
  authenticated: false,
});
assert.equal(
  (await call("/api/account/workspaces", { user: null })).status,
  401,
);
assert.equal(
  (
    await call("/api/account/profile", {
      method: "POST",
      origin: "https://evil.example",
      data: { firstName: "A", lastName: "B", consentCloud: true },
    })
  ).status,
  403,
);
assert.equal(
  (
    await call("/api/account/profile", {
      method: "POST",
      origin: null,
      data: { firstName: "A", lastName: "B", consentCloud: true },
    })
  ).status,
  403,
);
assert.equal(
  (
    await call("/api/account/profile", {
      method: "POST",
      data: { firstName: "A", lastName: "B" },
    })
  ).status,
  400,
);
assert.equal(
  (
    await call("/api/account/profile", {
      method: "POST",
      data: { firstName: "<script>", lastName: "B", consentCloud: true },
    })
  ).status,
  400,
);
for (const user of [uid, other])
  assert.equal(
    (
      await call("/api/account/profile", {
        user,
        method: "POST",
        data: {
          firstName: user === uid ? "Amina" : "Omar",
          lastName: "Test Student",
          consentCloud: true,
        },
      })
    ).status,
    200,
  );
const id = crypto.randomUUID(),
  state = emptyWorkspace();
state.journey.questionnaire.ambitions = "Private student answer";
let save = await call("/api/account/workspaces/" + id, {
  method: "PUT",
  data: { revision: 0, state },
});
assert.equal(save.status, 200);
assert.equal((await save.json()).revision, 1);
const read = await (await call("/api/account/workspaces/" + id)).json();
assert.equal(
  read.state.journey.questionnaire.ambitions,
  "Private student answer",
);
assert.equal(
  (await call("/api/account/workspaces/" + id, { user: other })).status,
  404,
);
assert.equal(
  (
    await call("/api/account/active", {
      user: other,
      method: "POST",
      data: { id },
    })
  ).status,
  404,
);
assert.equal(
  (await (await call("/api/account/workspaces", { user: other })).json())
    .workspaces.length,
  0,
);
assert.equal(
  (
    await call("/api/account/workspaces/" + id, {
      user: other,
      method: "PUT",
      data: { revision: 1, state },
    })
  ).status,
  409,
);
const first = structuredClone(state),
  second = structuredClone(state);
first.journey.background = "An edit from the first device.";
second.journey.background = "An edit from another device.";
const results = await Promise.all([
  call("/api/account/workspaces/" + id, {
    method: "PUT",
    data: { revision: 1, state: first },
  }),
  call("/api/account/workspaces/" + id, {
    method: "PUT",
    data: { revision: 1, state: second },
  }),
]);
assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
assert.equal(
  (
    await call("/api/account/workspaces/" + id, {
      method: "PUT",
      data: { revision: 2, state: { version: 3 } },
    })
  ).status,
  400,
);
assert.equal(
  (await (await call("/api/account/workspaces/" + id)).json()).revision,
  2,
);
assert.equal((await call("/api/admin/students")).status, 401);
const directoryResponse = await handleApi(
  new Request(base + "/api/admin/students", {
    headers: { Authorization: "Bearer owner-only" },
  }),
  env,
);
const directory = await directoryResponse.json();
assert.equal(directory.total, 2);
assert.ok(!JSON.stringify(directory).includes("Private student answer"));
assert.equal(
  (await call("/api/account/export")).headers.get("Content-Disposition"),
  'attachment; filename="GoPlan-account.json"',
);
assert.equal(
  (await (await call("/api/account/export", { user: other })).json()).workspaces
    .length,
  0,
);
assert.equal(
  (await call("/api/account", { method: "DELETE", data: { confirm: "no" } }))
    .status,
  400,
);
assert.equal(
  (
    await call("/api/account", {
      method: "DELETE",
      data: { confirm: "DELETE MY GOPLAN DATA" },
    })
  ).status,
  200,
);
assert.equal((await (await call("/api/account")).json()).authenticated, false);
assert.equal(
  (await DB.prepare("SELECT COUNT(*) AS n FROM student_workspaces").first()).n,
  0,
);
assert.equal(
  (await (await call("/api/account", { user: other })).json()).profile
    .firstName,
  "Omar",
);
const spoof = await handleApi(
  new Request("http://localhost:4317/api/account", {
    headers: {
      "oai-authenticated-user-id": uid,
      "oai-authenticated-user-email": "owner@example.com",
    },
  }),
  env,
);
assert.deepEqual(await spoof.json(), { authenticated: false });
DB.close();
console.log(
  "Profiles and sync: consent, names, CSRF, account isolation, concurrent edits, invalid-state protection, private directory, export, deletion and local identity spoof rejection passed.",
);
