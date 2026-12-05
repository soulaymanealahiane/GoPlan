import {
  SERVICE_STAGES,
  STAGE_CHANGES,
  GLOBAL_CHANGES,
  GLOBAL_REQUESTS,
  SERVICE_API_BUDGET,
} from "../dist/service-policy.js";
import { releaseAdviserActionLease } from "./adviser-lease.mjs";
const fail = (message, status = 403, code = "SERVICE_LIMIT") => {
  throw Object.assign(Error(message), {
    status,
    code,
    retryable: status === 429 || status >= 500,
  });
};
export const serviceOwner = async (uid) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode("goplan-service-v1:" + uid),
      ),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
export async function serviceEntitlement(db, uid) {
  if (!db)
    fail("Your service allowance is unavailable.", 503, "SERVICE_UNAVAILABLE");
  const owner = await serviceOwner(uid);
  let row = await db
    .prepare("SELECT * FROM service_entitlements WHERE id=?")
    .bind(owner)
    .first();
  if (!row) {
    const legacy = await db
      .prepare(
        "SELECT id,state,phase FROM student_workspaces WHERE user_id=? ORDER BY updated_at DESC LIMIT 1",
      )
      .bind(uid)
      .first();
    let state;
    try {
      state = legacy ? JSON.parse(legacy.state) : null;
    } catch {}
    const saved = state?.plan?.finalizedAt || legacy?.phase === "saved" ? 1 : 0,
      step = saved || state?.draftPlan ? 5 : 0;
    await db
      .prepare(
        "INSERT OR IGNORE INTO service_entitlements(id,step,saved,initial_mask,workspace_id,created_at) VALUES(?,?,?,?,?,?)",
      )
      .bind(
        owner,
        step,
        saved,
        step === 5 ? 31 : 0,
        legacy?.id || null,
        Date.now(),
      )
      .run();
    row = await db
      .prepare("SELECT * FROM service_entitlements WHERE id=?")
      .bind(owner)
      .first();
  }
  return row;
}
export function allowanceView(row) {
  return {
    version: 1,
    step: row.step,
    saved: !!row.saved,
    initialMask: row.initial_mask,
    stageChanges: SERVICE_STAGES.map(
      (_, i) => STAGE_CHANGES - row["change" + i],
    ),
    globalRemaining: GLOBAL_CHANGES - row.global_used,
    workspaceId: row.workspace_id,
    apiBudget: SERVICE_API_BUDGET,
  };
}
export async function beginServiceAction(db, uid, { id, kind, step }) {
  const row = await serviceEntitlement(db, uid),
    owner = row.id;
  if (
    typeof id !== "string" ||
    !/^[-a-zA-Z0-9]{16,80}$/.test(id) ||
    !["initial", "stage", "global"].includes(kind) ||
    !Number.isInteger(step) ||
    step < 0 ||
    step > 4
  )
    fail("Invalid service action.", 400);
  const old = await db
    .prepare("SELECT * FROM service_actions WHERE id=?")
    .bind(id)
    .first();
  if (old) {
    if (old.owner !== owner || old.kind !== kind || old.step !== step)
      fail("This action belongs to another request.");
    return { action: id, allowance: allowanceView(row) };
  }
  if (kind === "initial") {
    const first = await db
      .prepare(
        "SELECT id FROM service_actions WHERE owner=? AND kind='initial' AND step=?",
      )
      .bind(owner, step)
      .first();
    if (first) return { action: first.id, allowance: allowanceView(row) };
  }
  const now = Date.now(),
    column = "change" + step;
  const condition =
    kind === "global"
      ? `saved=1 AND global_used<${GLOBAL_CHANGES}`
      : `saved=0 AND step=${step} AND ${kind === "initial" ? `(initial_mask & ${1 << step})=0` : `${column}<${STAGE_CHANGES}`}`;
  const assignment =
    kind === "global"
      ? "global_used=global_used+1"
      : kind === "stage"
        ? `${column}=${column}+1`
        : `initial_mask=initial_mask | ${1 << step}`;
  const result = await db.batch([
    db
      .prepare(
        `UPDATE service_entitlements SET ${assignment} WHERE id=? AND ${condition} AND NOT EXISTS(SELECT 1 FROM service_actions WHERE id=?)`,
      )
      .bind(owner, id),
    db
      .prepare(
        "INSERT INTO service_actions(id,owner,kind,step,max_calls,created_at) SELECT ?,?,?,?,?,? WHERE changes()=1",
      )
      .bind(
        id,
        owner,
        kind,
        step,
        kind === "global" ? GLOBAL_REQUESTS : 1,
        now,
      ),
  ]);
  if (!result[0].meta?.changes) {
    const retry = await db
      .prepare("SELECT owner,kind,step FROM service_actions WHERE id=?")
      .bind(id)
      .first();
    if (
      !retry ||
      retry.owner !== owner ||
      retry.kind !== kind ||
      retry.step !== step
    )
      fail(
        kind === "global"
          ? "Your five global AI changes have been used. Manual editing and Excel export remain available."
          : "This stage has no more AI changes available. Continue to the next stage.",
      );
  }
  return {
    action: id,
    allowance: allowanceView(await serviceEntitlement(db, uid)),
  };
}
export async function advanceService(db, uid, step) {
  const row = await serviceEntitlement(db, uid);
  if (!Number.isInteger(step) || step < 0 || step > 4)
    fail("Invalid stage.", 400);
  if (row.step === step + 1) return allowanceView(row);
  const result = await db
    .prepare(
      "UPDATE service_entitlements SET step=step+1 WHERE id=? AND step=? AND saved=0 AND (initial_mask & ?)!=0",
    )
    .bind(row.id, step, 1 << step)
    .run();
  if (!result.meta?.changes) fail("Finish this stage before continuing.");
  return allowanceView(await serviceEntitlement(db, uid));
}
export async function reserveServiceCall(
  db,
  uid,
  actionId,
  stage,
  requestHash,
) {
  const row = await serviceEntitlement(db, uid),
    action = await db
      .prepare("SELECT * FROM service_actions WHERE id=? AND owner=?")
      .bind(actionId || "", row.id)
      .first();
  if (!action)
    fail(
      "Start this request from your GoPlan workspace.",
      403,
      "SERVICE_ACTION_REQUIRED",
    );
  const allowed =
    action.kind === "global"
      ? [
          "change",
          "question",
          "direction",
          "courses",
          "targets",
          "pace",
          "replan",
        ]
      : [SERVICE_STAGES[action.step].agent];
  if (!allowed.includes(stage))
    fail("This AI request does not belong to the current stage.");
  const recovered = await db
    .prepare("SELECT response,status FROM service_calls WHERE id=? AND owner=?")
    .bind(action.id + ":reviewed", row.id)
    .first();
  if (recovered?.response)
    return { cached: JSON.parse(recovered.response), status: recovered.status };
  const id = action.id + ":" + requestHash,
    existing = await db
      .prepare(
        "SELECT state,response,status,created_at FROM service_calls WHERE id=? AND owner=?",
      )
      .bind(id, row.id)
      .first();
  if (existing?.response)
    return { cached: JSON.parse(existing.response), status: existing.status };
  if (action.kind !== "global" && (row.saved || row.step !== action.step))
    fail("This stage is complete. Use a global change from Your space.");
  if (existing) {
    // A killed Worker never reaches finally. Expire the receipt, never the spent
    // allowance: an ambiguous paid attempt must not buy another generation.
    if (Date.now() - existing.created_at > 240000) {
      const interrupted = {
        error: "This request was interrupted. Your plan is saved.",
        code: "REQUEST_INTERRUPTED",
        retryable: false,
      };
      await db
        .prepare(
          "UPDATE service_calls SET state='finished',response=?,status=409 WHERE id=? AND owner=? AND state='running'",
        )
        .bind(JSON.stringify(interrupted), id, row.id)
        .run();
      const settled = await db
        .prepare(
          "SELECT response,status FROM service_calls WHERE id=? AND owner=?",
        )
        .bind(id, row.id)
        .first();
      return { cached: JSON.parse(settled.response), status: settled.status };
    }
    fail("This request is still finishing. Please wait.", 429, "AGENT_BUSY");
  }
  const results = await db.batch([
    db
      .prepare(
        "UPDATE service_actions SET calls=calls+1 WHERE id=? AND owner=? AND calls<max_calls AND NOT EXISTS(SELECT 1 FROM service_calls WHERE id=?)",
      )
      .bind(action.id, row.id, id),
    db
      .prepare(
        "INSERT INTO service_calls(id,action_id,owner,state,created_at) SELECT ?,?,?,'running',? WHERE changes()=1",
      )
      .bind(id, action.id, row.id, Date.now()),
  ]);
  if (!results[0].meta?.changes)
    fail(
      "This request is already used. Choose manually or send a new request if you have changes remaining.",
      403,
      "SERVICE_ACTION_USED",
    );
  return {
    id,
    action,
    allowance: allowanceView(row),
    finish: async (body, status) => {
      await db
        .prepare(
          "UPDATE service_calls SET state='finished',response=?,status=? WHERE id=? AND owner=? AND state='running' AND NOT EXISTS(SELECT 1 FROM service_calls WHERE id=?)",
        )
        .bind(JSON.stringify(body), status, id, row.id, action.id + ":reviewed")
        .run();
      const winner = await db
        .prepare(
          "SELECT response,status FROM service_calls WHERE owner=? AND (id=? OR id=?) ORDER BY CASE WHEN id=? THEN 0 ELSE 1 END LIMIT 1",
        )
        .bind(row.id, action.id + ":reviewed", id, action.id + ":reviewed")
        .first();
      return winner?.response
        ? { body: JSON.parse(winner.response), status: winner.status }
        : { body, status };
    },
  };
}

// Settle only an INITIAL Companies/Exchanges action. No new action, model call,
// quota refund or new allowance. A late provider response cannot replace this.
export async function recoverInitialTargets(
  db,
  uid,
  actionId,
  value,
  { interruptedOnly = false } = {},
) {
  const row = await serviceEntitlement(db, uid),
    action = await db
      .prepare("SELECT * FROM service_actions WHERE id=? AND owner=?")
      .bind(actionId || "", row.id)
      .first();
  if (!action || action.kind !== "initial" || ![2, 3].includes(action.step))
    fail(
      "Open your current opportunity stage before retrying.",
      403,
      "SERVICE_ACTION_REQUIRED",
    );
  const completed = () =>
    db
      .prepare(
        "SELECT response,status FROM service_calls WHERE action_id=? AND owner=? AND status=200 AND response IS NOT NULL ORDER BY CASE WHEN id=? THEN 0 ELSE 1 END,created_at DESC LIMIT 1",
      )
      .bind(action.id, row.id, action.id + ":reviewed")
      .first();
  const release = async () => {
    try {
      await releaseAdviserActionLease(db, row.id, action.id);
    } catch {
      console.warn("Recovered opportunity lease cleanup deferred to expiry.");
    }
  };
  const ready = await completed();
  if (ready) {
    await release();
    return JSON.parse(ready.response);
  }
  if (row.saved || row.step !== action.step)
    fail("This stage is complete. Open your saved plan.", 403, "SERVICE_LIMIT");
  if (interruptedOnly) {
    const running = await db
      .prepare(
        "SELECT created_at FROM service_calls WHERE action_id=? AND owner=? AND state='running' ORDER BY created_at DESC LIMIT 1",
      )
      .bind(action.id, row.id)
      .first();
    if (!action.calls || (running && Date.now() - running.created_at < 60000))
      return null;
  }
  const body = JSON.stringify(typeof value === "function" ? value() : value),
    id = action.id + ":reviewed";
  await db.batch([
    db
      .prepare(
        "INSERT OR IGNORE INTO service_calls(id,action_id,owner,state,response,status,created_at) SELECT ?,?,?,'finished',?,200,? WHERE NOT EXISTS(SELECT 1 FROM service_calls WHERE action_id=? AND owner=? AND status=200 AND response IS NOT NULL)",
      )
      .bind(id, action.id, row.id, body, Date.now(), action.id, row.id),
    db
      .prepare(
        "UPDATE service_calls SET state='finished',response=?,status=200 WHERE action_id=? AND owner=? AND state='running' AND EXISTS(SELECT 1 FROM service_calls WHERE id=?)",
      )
      .bind(body, action.id, row.id, id),
  ]);
  const winner = await completed();
  await release();
  return JSON.parse(winner.response);
}
export async function serviceEndpoint(request, env, identity) {
  const json = (data, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  try {
    if (!identity)
      return json({ error: "Sign in to open your service allowance." }, 401);
    const url = new URL(request.url);
    if (
      request.headers.get("Origin") &&
      request.headers.get("Origin") !== url.origin
    )
      fail("Open this action from GoPlan.");
    if (request.method === "GET")
      return json({
        allowance: allowanceView(await serviceEntitlement(env.DB, identity.id)),
      });
    if (
      request.method !== "POST" ||
      request.headers.get("Origin") !== url.origin
    )
      fail("Open this action from GoPlan.");
    if (Number(request.headers.get("Content-Length")) > 1024)
      fail("Request too large.", 413);
    const text = await request.text();
    if (text.length > 1024) fail("Request too large.", 413);
    const data = JSON.parse(text);
    if (url.pathname === "/api/service/action")
      return json(await beginServiceAction(env.DB, identity.id, data));
    if (url.pathname === "/api/service/advance")
      return json({
        allowance: await advanceService(env.DB, identity.id, data.step),
      });
    return json({ error: "Not found." }, 404);
  } catch (e) {
    return json(
      {
        error: e.status
          ? e.message
          : "Your service allowance is unavailable. Please retry.",
        code: e.code || "SERVICE_UNAVAILABLE",
        ...(e.retryable === false ? { retryable: false } : {}),
      },
      e.status || 503,
    );
  }
}
