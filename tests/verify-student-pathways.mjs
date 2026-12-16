import assert from "node:assert/strict";
import { localDatabase } from "../server/local-db.mjs";
import { handleApi } from "../server/api.mjs";
import { studentDirectory } from "../server/accounts.mjs";
import { testSession } from "./session-fixture.mjs";

const DB = localDatabase(":memory:");
const env = { DB, ADMIN_EMAILS: "owner@example.invalid" };
const owner = await testSession(DB, "owner", "owner@example.invalid");
const student = await testSession(DB, "student");
const base = "https://planwithgoplan.com/api/admin/students";
const get = (headers, cursor = "") =>
  handleApi(
    new Request(
      base + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
      { headers },
    ),
    env,
  );
const joined = 1700000000000;
for (let index = 0; index < 212; index++) {
  const id = "student-" + String(index).padStart(3, "0");
  await DB.prepare(
    "INSERT INTO student_profiles(id,email,first_name,last_name,created_at,last_seen_at,consent_version) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(
      id,
      id + "@example.invalid",
      "Synthetic",
      id,
      joined,
      joined + index,
      "fixture",
    )
    .run();
}
const save = async (
  index,
  state,
  id = "workspace-" + index,
  updated = joined,
) => {
  const uid = "student-" + String(index).padStart(3, "0");
  await DB.prepare(
    "INSERT INTO student_workspaces(user_id,id,title,phase,state,revision,updated_at) VALUES(?,?,?,?,?,1,?)",
  )
    .bind(
      uid,
      id,
      "Synthetic plan",
      "saved",
      typeof state === "string" ? state : JSON.stringify(state),
      updated,
    )
    .run();
  return id;
};
await save(0, {
  plan: {
    profile: {
      program: "BSCSC",
      track: "AI",
      minor: "business-administration",
    },
    tracking: { secret: "PRIVATE GRADE" },
  },
  journey: {
    programChosen: true,
    profile: { program: "BBA", track: "FIN" },
    questionnaire: { ambitions: "PRIVATE ANSWER" },
  },
  draftPlan: { profile: { program: "BBA", track: "MKT" } },
});
await save(1, {
  plan: {
    profile: {
      program: "BBA",
      track: "FIN",
      secondTrack: "MKT",
      minor: "mathematics",
    },
  },
});
await save(2, {
  journey: {
    programChosen: false,
    profile: { program: "BSCSC", track: "ACS" },
  },
});
await save(3, {
  journey: {
    programChosen: true,
    profile: {
      program: "BSEMS",
      track: "DSS",
      minor: "business-administration",
    },
  },
});
await save(4, { plan: { profile: { program: "BAIS", track: "ignored" } } });
await save(5, { plan: { profile: { program: "MSSE", track: "CSC5333" } } });
await save(6, "broken JSON");
await save(7, {
  plan: { profile: { program: "BBA", track: "FIN", minor: "mathematics" } },
});
await save(8, { plan: { profile: { program: "BSRESE" } } });
await save(9, {
  plan: { profile: { program: "retired-unknown", name: "PRIVATE ANSWER" } },
});
const active = await save(
  10,
  { plan: { profile: { program: "BACS" } } },
  "active-plan",
  joined - 100,
);
await save(
  10,
  { plan: { profile: { program: "BBA", track: "MKT" } } },
  "newer-plan",
  joined + 100,
);
await DB.prepare("UPDATE student_profiles SET active_workspace_id=? WHERE id=?")
  .bind(active, "student-010")
  .run();
await DB.prepare("UPDATE student_profiles SET active_workspace_id=? WHERE id=?")
  .bind(active, "student-007")
  .run();

assert.equal((await get({})).status, 401);
assert.equal((await get(student)).status, 401);
assert.equal((await get(owner, "invalid")).status, 400);
const rows = [];
let cursor = "";
do {
  const response = await get(owner, cursor);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Cache-Control"), /private.*no-store/);
  const result = await response.json();
  assert.equal(result.total, 212);
  assert.ok(result.students.length <= 100);
  rows.push(...result.students);
  cursor = result.nextCursor || "";
} while (cursor);
assert.equal(rows.length, 212);
assert.equal(new Set(rows.map((row) => row.id)).size, 212);
const path = (index) =>
  rows.find((row) => row.id === "student-" + String(index).padStart(3, "0"))
    .academicPath;
assert.equal(path(0).degree, "Bachelor of Science");
assert.equal(path(0).major, "Computer Science");
assert.equal(path(0).minor, "Business Administration");
assert.equal(path(0).status, "Saved roadmap");
assert.equal(path(0).focusLabel, "Specialization");
assert.deepEqual(path(0).focuses, ["Artificial Intelligence"]);
assert.deepEqual(path(1).focuses, ["Finance", "Marketing"]);
assert.equal(path(1).minor, null);
assert.equal(path(1).minorApplicable, false);
assert.equal(path(2).programId, null);
assert.equal(path(2).status, "No direction chosen");
assert.equal(path(3).focusLabel, "Thematic area");
assert.equal(path(3).status, "Building roadmap");
assert.equal(path(4).focusLabel, null);
assert.equal(path(5).degree, "Master of Science");
assert.equal(path(5).focusLabel, "Completion route");
assert.equal(path(6).status, "Plan unavailable");
assert.equal(
  path(7).programId,
  "BBA",
  "An active-workspace pointer cannot select a different student's plan",
);
assert.equal(path(7).minor, "Mathematics");
assert.equal(path(8).minorApplicable, false);
assert.equal(path(9).status, "Degree unavailable");
assert.equal(
  path(10).programId,
  "BACS",
  "The active saved workspace precedes a newer historical workspace",
);
assert.equal(path(211).status, "No roadmap yet");
assert.ok(!JSON.stringify(rows).includes("PRIVATE"));

await DB.prepare("UPDATE student_workspaces SET state=? WHERE user_id=?")
  .bind(
    JSON.stringify({ plan: { profile: { program: "BBA", track: "FIN" } } }),
    "student-000",
  )
  .run();
let page = await studentDirectory(env);
while (!page.students.some((row) => row.id === "student-000"))
  page = await studentDirectory(env, page.nextCursor);
assert.equal(
  page.students.find((row) => row.id === "student-000").academicPath.programId,
  "BBA",
  "Later accepted choices appear without a backfill or another profile save",
);
DB.close();
console.log(
  "Student pathways: all 212 historical profiles, stable paging, saved-plan precedence, pending choices, applicable focuses and minors, corrupt records, cross-account isolation, live updates and private-data exclusion passed.",
);
