import { authEndpoint } from "../server/auth.mjs";
import { scrubStudentInput } from "../server/privacy-filter.mjs";
import assert from "node:assert/strict";
import { localDatabase } from "../server/local-db.mjs";
import { reservePlatformBudget } from "../server/platform-budget.mjs";
import { followsSeason } from "../src/shared/term-sequence.js";
const DB = localDatabase(":memory:");
const env = { DB, GOPLAN_MONTHLY_AI_CENTS: 50, GOPLAN_DEMO_AI_REQUESTS: 1 };
const charge = (user, id, month = "2026-12") =>
  reservePlatformBudget(env, user, id, new Date(month + "-01T00:00:00Z"));
await charge("a", "1");
await assert.rejects(charge("a", "2"), { code: "PLATFORM_BUDGET" });
const race = await Promise.allSettled([charge("b", "3"), charge("c", "4")]);
assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
await assert.rejects(charge("d", "5"), { code: "PLATFORM_BUDGET" });
await charge("d", "6", "2027-01");
env.GOPLAN_ACCESS_MODE = "roster";
await charge("d", "7", "2027-01");
env.GOPLAN_MONTHLY_AI_CENTS = 0;
await assert.rejects(charge("e", "8", "2027-02"), { code: "PLATFORM_BUDGET" });
assert.ok(
  followsSeason(
    "Fall",
    { season: "Fall", year: 2026 },
    { season: "Spring", year: 2027 },
  ),
);
assert.ok(
  !followsSeason(
    "Spring",
    { season: "Spring", year: 2025 },
    { season: "Summer", year: 2026 },
  ),
);
DB.close();

assert.deepEqual(
  scrubStudentInput({
    goal: "Contact x@example.edu, +212612345678, CIN AB123456.",
  }),
  { goal: "Contact [email removed], [phone removed], [ID removed]." },
);

for (const value of [
  "127.0.0.1",
  "10.0.0.1",
  "::1",
  "::ffff:192.168.1.1",
  "169.254.169.254",
])
  assert.equal(publicAddress(value), false);
assert.equal(publicAddress("1.1.1.1"), true);
import { publicAddress } from "../server/node-public-fetch.mjs";

const DB2 = localDatabase(":memory:");
const authEnv = {
  DB: DB2,
  SUPABASE_URL: "https://fixture.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "fixture",
  TURNSTILE_SITE_KEY: "public-fixture",
  TURNSTILE_SECRET_KEY: "secret-fixture",
};
let sent = 0;
const send = (diagnostic, challenge = "short-lived-fixture") =>
  authEndpoint(
    new Request("https://planwithgoplan.com/api/auth/send", {
      method: "POST",
      headers: {
        Origin: "https://planwithgoplan.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email: "student@example.test", challenge }),
    }),
    authEnv,
    {
      authFetcher: async () => {
        sent++;
        return Response.json({});
      },
      challengeFetcher: async () =>
        Response.json({
          success: true,
          hostname: "planwithgoplan.com",
          action: "email_send",
          ...diagnostic,
        }),
    },
  );
assert.equal((await send({}, "")).status, 400);
assert.equal((await send({ hostname: "other.example" })).status, 403);
assert.equal((await send({ action: "other" })).status, 403);
assert.equal(sent, 0);
assert.equal((await send({})).status, 200);
assert.equal(sent, 1);
DB2.close();
