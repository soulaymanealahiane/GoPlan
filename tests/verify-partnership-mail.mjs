import assert from "node:assert/strict";
import { localDatabase } from "../server/local-db.mjs";
import { handleApi } from "../server/api.mjs";
import { notifyPartnership } from "../server/partnership-mail.mjs";
import { OFFER_DEFAULTS } from "../src/university-offer.js";
import { testSession } from "../tests/session-fixture.mjs";
const DB = localDatabase(":memory:"),
  base = "https://planwithgoplan.com",
  env = {
    DB,
    ADMIN_EMAILS: "owner@example.com",
    RESEND_API_KEY: "synthetic-mail-credential",
  };
const inquiry = {
  name: "Synthetic <Contact>",
  email: "contact@university.example",
  university: "Synthetic University",
  message: "Please discuss this package. <script>untrusted</script>",
  offer: { ...OFFER_DEFAULTS, roadmaps: 2 },
  submissionId: crypto.randomUUID(),
};
const post = (path, body, headers = {}) =>
  new Request(base + path, {
    method: "POST",
    headers: { Origin: base, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
let mailCalls = 0,
  mailBodies = [],
  mailHeaders = [];
const mailFetcher = async (url, init) => {
  mailCalls++;
  assert.equal(url, "https://api.resend.com/emails");
  assert.equal(init.redirect, "manual");
  const data = JSON.parse(init.body);
  mailBodies.push(init.body);
  mailHeaders.push(init.headers);
  assert.deepEqual(data.to, ["partnerships@planwithgoplan.com"]);
  assert.equal(data.reply_to, inquiry.email);
  assert.ok(data.text.includes("US$0.89"));
  assert.ok(!data.html);
  assert.ok(!data.subject.includes("Contact"));
  assert.ok(!data.text.includes(env.RESEND_API_KEY));
  assert.equal(
    (
      await DB.prepare("SELECT id FROM partnership_inquiries WHERE id=?")
        .bind(inquiry.submissionId)
        .first()
    ).id,
    inquiry.submissionId,
    "Save before sending.",
  );
  return Response.json({ id: "synthetic-email-provider-id" });
};
const send = (body = inquiry, options = {}) =>
  handleApi(post("/api/partnerships", body), env, {
    mailFetcher,
    clientAddress: crypto.randomUUID(),
    ...options,
  });
assert.equal((await send()).status, 201);
assert.equal(mailCalls, 1);
let row = await DB.prepare("SELECT * FROM partnership_inquiries WHERE id=?")
  .bind(inquiry.submissionId)
  .first();
assert.equal(row.email_state, "accepted");
assert.equal(JSON.parse(row.offer_json).roadmaps, 2);
await Promise.all([send(), send(), send()]);
assert.equal(mailCalls, 1, "Replayed submissions must not send more mail.");
assert.equal(
  (await DB.prepare("SELECT COUNT(*) AS n FROM partnership_inquiries").first())
    .n,
  1,
);
assert.equal((await send({ ...inquiry, message: "changed" })).status, 409);
assert.equal(
  (
    await send({
      ...inquiry,
      submissionId: crypto.randomUUID(),
      offer: { ...OFFER_DEFAULTS, global: -1 },
    })
  ).status,
  400,
);
assert.equal((await send({ ...inquiry, submissionId: "bad-id" })).status, 400);
assert.equal(
  (await send({ ...inquiry, email: "a@example.com\r\nBcc: other@example.com" }))
    .status,
  400,
);
assert.equal(
  (
    await handleApi(
      post("/api/partnerships", inquiry, { Origin: "https://foreign.example" }),
      env,
      { mailFetcher },
    )
  ).status,
  403,
);
assert.equal((await send({ ...inquiry, website: "bot" })).status, 200);
assert.equal(mailCalls, 1);
const failId = crypto.randomUUID(),
  failed = { ...inquiry, submissionId: failId };
let failures = 0;
assert.equal(
  (
    await send(failed, {
      mailFetcher: async () => {
        failures++;
        throw Error("synthetic secret-bearing network failure");
      },
    })
  ).status,
  201,
);
assert.equal(failures, 2);
row = await DB.prepare("SELECT * FROM partnership_inquiries WHERE id=?")
  .bind(failId)
  .first();
assert.equal(row.email_state, "failed");
assert.equal(row.email_error, "mail_unconfirmed");
assert.ok(!JSON.stringify(row).includes("secret-bearing"));
assert.equal(
  (
    await send(failed, {
      mailFetcher: async () => {
        failures++;
        throw Error();
      },
    })
  ).status,
  201,
);
assert.equal(failures, 2, "Failed retries have a cooldown.");
const owner = await testSession(DB, "synthetic-owner", "owner@example.com");
assert.equal(
  (
    await handleApi(
      post("/api/admin/partnerships/retry-email", { id: failId }),
      env,
      { mailFetcher },
    )
  ).status,
  401,
);
assert.equal(
  (
    await handleApi(
      post(
        "/api/admin/partnerships/retry-email",
        { id: failId },
        { ...owner, Origin: "https://foreign.example" },
      ),
      env,
      { mailFetcher },
    )
  ).status,
  403,
);
assert.equal(
  (
    await handleApi(
      post("/api/admin/partnerships/retry-email", { id: failId }, owner),
      env,
      { mailFetcher },
    )
  ).status,
  200,
);
await DB.prepare(
  "UPDATE partnership_inquiries SET email_updated_at=? WHERE id=?",
)
  .bind(Date.now() - 61000, failId)
  .run();
const retry = await handleApi(
  post("/api/admin/partnerships/retry-email", { id: failId }, owner),
  env,
  {
    mailFetcher: async (url, init) => {
      assert.equal(
        init.headers["Idempotency-Key"],
        "partnership-inquiry/" + failId,
      );
      return Response.json({ id: "synthetic-retry-provider-id" });
    },
  },
);
assert.equal((await retry.json()).state, "accepted");
const old = crypto.randomUUID();
await DB.prepare(
  "INSERT INTO partnership_inquiries(id,name,email,university,message,created_at,email_state,email_attempted_at,email_updated_at) VALUES(?,?,?,?,?,?,'failed',?,?)",
)
  .bind(
    old,
    "Old",
    "old@example.com",
    "Old University",
    "Old message",
    Date.now() - 86400000,
    Date.now() - 86400000,
    Date.now() - 86400000,
  )
  .run();
assert.equal(
  (await notifyPartnership(old, env, { mailFetcher })).state,
  "review_needed",
  "No ambiguous retry after provider deduplication window.",
);
let unconfigured = { ...inquiry, submissionId: crypto.randomUUID() };
assert.equal(
  (
    await handleApi(post("/api/partnerships", unconfigured), {
      ...env,
      RESEND_API_KEY: "",
    })
  ).status,
  201,
);
assert.equal(
  (
    await DB.prepare("SELECT email_state FROM partnership_inquiries WHERE id=?")
      .bind(unconfigured.submissionId)
      .first()
  ).email_state,
  "unconfigured",
);
const list = await handleApi(
  new Request(base + "/api/admin/partnerships", { headers: owner }),
  env,
);
const adminData = await list.json();
assert.ok(
  adminData.inquiries.some((r) => r.email_state === "accepted" && r.offer_json),
);
assert.equal(
  (await handleApi(new Request(base + "/api/admin/partnerships"), env)).status,
  401,
);
// A lease serializes two attempts before the first transport completes.
const concurrentId = crypto.randomUUID();
await DB.prepare(
  "INSERT INTO partnership_inquiries(id,name,email,university,message,created_at,email_state) VALUES(?,?,?,?,?,?,'pending')",
)
  .bind(
    concurrentId,
    "Concurrent",
    inquiry.email,
    "Synthetic",
    "Concurrent message",
    Date.now(),
  )
  .run();
let release,
  transportCalls = 0;
const transport = async () => {
  transportCalls++;
  await new Promise((r) => (release = r));
  return Response.json({ id: "synthetic-concurrent-id" });
};
const first = notifyPartnership(concurrentId, env, { mailFetcher: transport });
for (let i = 0; i < 5 && !release; i++)
  await new Promise((r) => setImmediate(r));
assert.equal(
  (await notifyPartnership(concurrentId, env, { mailFetcher: transport }))
    .state,
  "sending",
);
release();
assert.equal((await first).state, "accepted");
assert.equal(transportCalls, 1);
const globalId = crypto.randomUUID();
await DB.prepare(
  "INSERT INTO partnership_inquiries(id,name,email,university,message,created_at,email_state) VALUES(?,?,?,?,?,?,'pending')",
)
  .bind(
    globalId,
    "Global fetch",
    inquiry.email,
    "Synthetic",
    "Global fetch binding test",
    Date.now(),
  )
  .run();
const nativeFetch = globalThis.fetch;
let boundCalls = 0;
try {
  globalThis.fetch = async function (url, init) {
    if (!["manual", "follow"].includes(init.redirect))
      throw new TypeError(
        "Invalid redirect value, must be one of follow or manual",
      );
    assert.equal(this, globalThis);
    boundCalls++;
    return Response.json({ id: "synthetic-bound-fetch-id" });
  };
  assert.equal((await notifyPartnership(globalId, env)).state, "accepted");
  assert.equal(boundCalls, 1);
} finally {
  globalThis.fetch = nativeFetch;
}
const redirectId = crypto.randomUUID();
await DB.prepare(
  "INSERT INTO partnership_inquiries(id,name,email,university,message,created_at,email_state) VALUES(?,?,?,?,?,?,'pending')",
)
  .bind(
    redirectId,
    "Redirect",
    inquiry.email,
    "Synthetic",
    "Redirect rejection test",
    Date.now(),
  )
  .run();
let redirectCalls = 0;
assert.equal(
  (
    await notifyPartnership(redirectId, env, {
      mailFetcher: async (url, init) => {
        redirectCalls++;
        assert.equal(url, "https://api.resend.com/emails");
        assert.equal(init.redirect, "manual");
        return new Response(null, {
          status: 302,
          headers: { Location: "https://foreign.example" },
        });
      },
    })
  ).state,
  "failed",
);
assert.equal(redirectCalls, 1);
assert.equal(
  (
    await DB.prepare("SELECT email_error FROM partnership_inquiries WHERE id=?")
      .bind(redirectId)
      .first()
  ).email_error,
  "mail_http_302",
);
DB.close();
console.log(
  "Passed inquiry persistence, fixed recipient, safe reply-to/plain text, package context, duplicate submissions, concurrent sends, failure retention, cooldown, owner-only retry, idempotency window, missing configuration, native fetch binding and private admin status. Synthetic mail only.",
);
