import {
  serviceEntitlement,
  serviceOwner,
  allowanceView,
} from "./service-allowance.mjs";
import { accountIdentity } from "./auth.mjs";
import { validateSavedWorkspace } from "../src/guidance.js";
import { hash } from "./feedback.mjs";
import { privateHeaders } from "./admin-auth.mjs";
import DATA from "../src/academic-data.js";
import {
  degreePolicy,
  normalizeDegreeSelection,
} from "../src/degree-policy.js";
import { selectedMinor } from "../src/minors.js";
import { purgeTestArchives } from "./test-reset.mjs";
const uuid = (s) =>
  typeof s === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
const fail = (message, status = 400) => {
  throw Object.assign(Error(message), { status });
};
export const studentIdentity = accountIdentity;
const profile = (row) =>
  row
    ? {
        id: row.id,
        firstName: row.first_name,
        lastName: row.last_name,
        email: row.email,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
        activeWorkspaceId: row.active_workspace_id,
      }
    : null;
function names(data) {
  const clean = (v) =>
    typeof v === "string" ? v.normalize("NFC").trim().replace(/\s+/g, " ") : "";
  const firstName = clean(data.firstName),
    lastName = clean(data.lastName);
  if (
    !firstName ||
    !lastName ||
    firstName.length > 80 ||
    lastName.length > 80 ||
    /[\x00-\x1f<>]/.test(firstName + lastName)
  )
    fail("Enter your first and last name (up to 80 characters each).");
  return { firstName, lastName };
}
async function body(request) {
  if (!request.headers.get("Content-Type")?.startsWith("application/json"))
    fail("Use JSON.", 415);
  const reader = request.body?.getReader();
  if (!reader) fail("Missing request.");
  let length = 0,
    parts = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 2000000) {
      await reader.cancel();
      fail("This plan exceeds the 2 MB cloud-save limit. Keep a backup.", 413);
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const p of parts) {
    bytes.set(p, offset);
    offset += p.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    fail("Invalid JSON.");
  }
}
export async function accountEndpoint(request, env) {
  const url = new URL(request.url),
    json = (data, status = 200) =>
      Response.json(data, { status, headers: privateHeaders });
  try {
    const identity = await studentIdentity(request, env);
    if (!identity)
      return json(
        url.pathname === "/api/account" && request.method === "GET"
          ? { authenticated: false }
          : {
              error: "Sign in to access your account.",
              code: "SIGN_IN_REQUIRED",
            },
        url.pathname === "/api/account" && request.method === "GET" ? 200 : 401,
      );
    if (
      request.headers.get("X-GoPlan-Account") &&
      request.headers.get("X-GoPlan-Account") !== identity.id
    )
      return json(
        {
          error:
            "The signed-in account changed. Reload GoPlan before continuing.",
          code: "ACCOUNT_CHANGED",
        },
        409,
      );
    if (
      request.headers.get("Origin") &&
      request.headers.get("Origin") !== url.origin
    )
      return json({ error: "Use GoPlan on this website." }, 403);
    if (
      !["GET", "HEAD"].includes(request.method) &&
      (request.headers.get("Origin") !== url.origin ||
        request.headers.get("Sec-Fetch-Site") === "cross-site")
    )
      return json({ error: "Open this action from GoPlan." }, 403);
    if (!env.DB)
      fail(
        "Account storage is temporarily unavailable. Your device copy is unchanged.",
        503,
      );
    const db = env.DB,
      uid = identity.id,
      now = Date.now();
    const row = await db
      .prepare("SELECT * FROM student_profiles WHERE id=?")
      .bind(uid)
      .first();
    if (url.pathname === "/api/account" && request.method === "GET") {
      if (row && now - row.last_seen_at > 900000)
        await db
          .prepare("UPDATE student_profiles SET last_seen_at=? WHERE id=?")
          .bind(now, uid)
          .run();
      return json({
        authenticated: true,
        identity: { id: uid, email: identity.email },
        profile: profile(row),
      });
    }
    if (url.pathname === "/api/account/profile" && request.method === "POST") {
      const data = await body(request),
        { firstName, lastName } = names(data);
      if (!row && data.consentCloud !== true)
        fail("Confirm cloud saving before creating your profile.");
      await db
        .prepare(
          `INSERT INTO student_profiles(id,email,first_name,last_name,created_at,last_seen_at,consent_version) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email,first_name=excluded.first_name,last_name=excluded.last_name,last_seen_at=excluded.last_seen_at`,
        )
        .bind(uid, identity.email, firstName, lastName, now, now, "2026-09-29")
        .run();
      return json({
        profile: profile(
          await db
            .prepare("SELECT * FROM student_profiles WHERE id=?")
            .bind(uid)
            .first(),
        ),
      });
    }
    if (!row) fail("Create your GoPlan profile first.", 409);
    if (
      url.pathname === "/api/account/workspaces" &&
      request.method === "GET"
    ) {
      return json({
        workspaces: (
          await db
            .prepare(
              "SELECT id,title,phase,revision,updated_at FROM student_workspaces WHERE user_id=? ORDER BY updated_at DESC LIMIT 20",
            )
            .bind(uid)
            .all()
        ).results,
      });
    }
    const match = url.pathname.match(/^\/api\/account\/workspaces\/([^/]+)$/);
    if (match) {
      const id = match[1];
      if (!uuid(id)) fail("Invalid roadmap identifier.");
      if (request.method === "GET") {
        const saved = await db
          .prepare(
            "SELECT id,state,revision,updated_at FROM student_workspaces WHERE user_id=? AND id=?",
          )
          .bind(uid, id)
          .first();
        if (!saved) fail("Roadmap not found.", 404);
        return json({
          id: saved.id,
          state: JSON.parse(saved.state),
          revision: saved.revision,
          updatedAt: saved.updated_at,
        });
      }
      if (request.method === "PUT") {
        const data = await body(request);
        if (!Number.isInteger(data.revision) || data.revision < 0)
          fail("Invalid saved revision.");
        const allowance = await serviceEntitlement(db, uid);
        if (data.revision === 0) {
          const existing = await db
            .prepare(
              "SELECT id FROM student_workspaces WHERE user_id=? LIMIT 1",
            )
            .bind(uid)
            .first();
          if (existing && existing.id !== id)
            return json(
              {
                error:
                  "Your service includes one roadmap. Open your saved plan to edit it.",
                code: "ONE_ROADMAP",
              },
              403,
            );
        }
        if (data.state?.phase === "saved" && allowance.step < 5)
          return json(
            {
              error: "Finish the five stages before saving your plan.",
              code: "FINISH_STAGES",
            },
            403,
          );
        let state;
        try {
          state = validateSavedWorkspace(data.state);
        } catch {
          fail(
            "The roadmap could not be validated. Your existing cloud copy is unchanged.",
          );
        }
        // Store the supported workspace fields only; never arbitrary authentication data.
        const clean = {
          version: 3,
          phase: state.phase,
          journey: state.journey,
          plan: state.plan,
          draftPlan: state.draftPlan,
          history: state.history,
          updatedAt: new Date(now).toISOString(),
        };
        const title = String(
            state.plan?.program?.name ||
              state.draftPlan?.program?.name ||
              "Plan in progress",
          ).slice(0, 160),
          serialized = JSON.stringify(clean);
        let result;
        if (data.revision === 0) {
          result = await db
            .prepare(
              `INSERT OR IGNORE INTO student_workspaces(user_id,id,title,phase,state,revision,updated_at) SELECT ?,?,?,?,?,1,? WHERE (SELECT COUNT(*) FROM student_workspaces WHERE user_id=?)<1`,
            )
            .bind(uid, id, title, state.phase, serialized, now, uid)
            .run();
        } else
          result = await db
            .prepare(
              "UPDATE student_workspaces SET title=?,phase=?,state=?,revision=revision+1,updated_at=? WHERE user_id=? AND id=? AND revision=?",
            )
            .bind(title, state.phase, serialized, now, uid, id, data.revision)
            .run();
        if (!result.meta?.changes) {
          const exists = await db
            .prepare(
              "SELECT revision FROM student_workspaces WHERE user_id=? AND id=?",
            )
            .bind(uid, id)
            .first();
          if (!exists && data.revision === 0)
            fail(
              "Your service includes one roadmap. Open your saved plan to edit it.",
              409,
            );
          return json(
            {
              error:
                "This roadmap changed on another device. Choose which version to keep.",
              code: "SYNC_CONFLICT",
            },
            409,
          );
        }
        await db
          .prepare(
            "UPDATE service_entitlements SET workspace_id=COALESCE(workspace_id,?),saved=CASE WHEN ?=1 THEN 1 ELSE saved END WHERE id=?",
          )
          .bind(id, state.phase === "saved" ? 1 : 0, allowance.id)
          .run();
        await db
          .prepare(
            "UPDATE student_profiles SET active_workspace_id=?,last_seen_at=? WHERE id=?",
          )
          .bind(id, now, uid)
          .run();
        return json({ id, revision: data.revision + 1, updatedAt: now });
      }
    }
    if (url.pathname === "/api/account/active" && request.method === "POST") {
      const data = await body(request);
      if (
        !uuid(data.id) ||
        !(await db
          .prepare("SELECT id FROM student_workspaces WHERE user_id=? AND id=?")
          .bind(uid, data.id)
          .first())
      )
        fail("Roadmap not found.", 404);
      await db
        .prepare(
          "UPDATE student_profiles SET active_workspace_id=?,last_seen_at=? WHERE id=?",
        )
        .bind(data.id, now, uid)
        .run();
      return json({ activeWorkspaceId: data.id });
    }
    if (url.pathname === "/api/account/export" && request.method === "GET") {
      const plans = (
        await db
          .prepare(
            "SELECT id,title,state,revision,updated_at FROM student_workspaces WHERE user_id=? ORDER BY updated_at DESC",
          )
          .bind(uid)
          .all()
      ).results.map((p) => ({ ...p, state: JSON.parse(p.state) }));
      const { results: problemReports } = await db
        .prepare(
          "SELECT message,created_at AS createdAt FROM demo_problem_reports WHERE user_id=? ORDER BY id DESC",
        )
        .bind(uid)
        .all();
      return new Response(
        JSON.stringify(
          {
            profile: profile(row),
            workspaces: plans,
            problemReports,
            serviceAllowance: allowanceView(await serviceEntitlement(db, uid)),
            exportedAt: new Date(now).toISOString(),
          },
          null,
          2,
        ),
        {
          headers: {
            ...privateHeaders,
            "Content-Type": "application/json",
            "Content-Disposition": 'attachment; filename="GoPlan-account.json"',
          },
        },
      );
    }
    if (url.pathname === "/api/account" && request.method === "DELETE") {
      const data = await body(request);
      if (data.confirm !== "DELETE MY GOPLAN DATA")
        fail("Confirm account deletion.");
      await purgeTestArchives(db, uid);
      await serviceEntitlement(db, uid);
      await db
        .prepare("DELETE FROM service_calls WHERE owner=?")
        .bind(await serviceOwner(uid))
        .run();
      await db.batch([
        db
          .prepare("DELETE FROM demo_problem_reports WHERE user_id=?")
          .bind(uid),
        db.prepare("DELETE FROM student_workspaces WHERE user_id=?").bind(uid),
        db.prepare("DELETE FROM student_profiles WHERE id=?").bind(uid),
        db.prepare("DELETE FROM auth_sessions WHERE user_id=?").bind(uid),
      ]);
      return json({ deleted: true });
    }
    return json({ error: "Unsupported account request." }, 405);
  } catch (e) {
    return json(
      {
        error: e.status
          ? e.message
          : "Account storage is temporarily unavailable. Keep your device copy and retry.",
      },
      e.status || 503,
    );
  }
}
function studentAcademicPath(row) {
  const empty = {
    status: row.invalid_state
      ? "Plan unavailable"
      : row.workspace_id
        ? "No direction chosen"
        : "No roadmap yet",
    degree: null,
    major: null,
    programId: null,
    minor: null,
    focusLabel: null,
    focuses: [],
    minorApplicable: false,
    updatedAt: row.workspace_updated_at || null,
  };
  const raw = JSON.parse(row.academic_profile);
  const program = DATA.programs.find((program) => program.id === raw.program);
  if (!program)
    return {
      ...empty,
      ...(row.academic_path ? { status: "Degree unavailable" } : {}),
    };
  const profile = normalizeDegreeSelection(raw);
  const policy = degreePolicy(program);
  const parts = program.name.split(" in ");
  const tracks = [profile.track, profile.secondTrack].filter(Boolean);
  return {
    status:
      row.academic_path === "$.plan.profile"
        ? "Saved roadmap"
        : "Building roadmap",
    degree: parts[0],
    major:
      parts.slice(1).join(" in ") ||
      program.name.replace(/^(Bachelor|Master) of /, ""),
    programId: program.id,
    minor: selectedMinor(profile)?.name || null,
    minorApplicable:
      policy.minorMode !== "none" &&
      !(program.id === "BBA" && profile.secondTrack),
    focusLabel: policy.maxTracks ? policy.trackLabel : null,
    focuses: tracks
      .map((id) => program.tracks.find((track) => track.id === id)?.name)
      .filter(Boolean),
    updatedAt: row.workspace_updated_at || null,
  };
}
export async function studentDirectory(env, cursor = "") {
  const match = cursor
    ? /^(\d{1,16}):([A-Za-z0-9_-]{1,128})$/.exec(cursor)
    : null;
  if (cursor && (!match || !Number.isSafeInteger(Number(match[1]))))
    fail("Invalid student list cursor.");
  const before = match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
  const beforeId = match?.[2] || "";
  const limit = 100;
  const rows = (
    await env.DB.prepare(
      `WITH selected AS (
      SELECT p.id,p.first_name,p.last_name,p.email,p.created_at,p.last_seen_at,
        w.id AS workspace_id,w.updated_at AS workspace_updated_at,
        CASE WHEN json_valid(w.state) THEN w.state ELSE '{}' END AS state,
        CASE WHEN w.id IS NOT NULL AND NOT json_valid(w.state) THEN 1 ELSE 0 END AS invalid_state,
        (SELECT a.id FROM test_reset_archives a WHERE a.user_id=p.id AND a.restored_at IS NULL ORDER BY a.created_at DESC LIMIT 1) AS reset_id
      FROM student_profiles p LEFT JOIN student_workspaces w ON w.user_id=p.id AND w.id=COALESCE(
        (SELECT id FROM student_workspaces WHERE user_id=p.id AND id=p.active_workspace_id),
        (SELECT id FROM student_workspaces WHERE user_id=p.id ORDER BY updated_at DESC,id DESC LIMIT 1)
      )
      WHERE p.created_at < ? OR (p.created_at = ? AND p.id < ?)
      ORDER BY p.created_at DESC,p.id DESC LIMIT ?
    ), choices AS (
      SELECT *,CASE WHEN json_type(state,'$.plan.profile')='object' THEN '$.plan.profile'
        WHEN json_extract(state,'$.journey.programChosen')=1 THEN '$.journey.profile' END AS academic_path
      FROM selected
    ) SELECT id,first_name,last_name,email,created_at,last_seen_at,reset_id,workspace_id,workspace_updated_at,invalid_state,academic_path,
      json_object('program',json_extract(state,academic_path||'.program'),
        'track',json_extract(state,academic_path||'.track'),
        'secondTrack',json_extract(state,academic_path||'.secondTrack'),
        'minor',json_extract(state,academic_path||'.minor')) AS academic_profile
      FROM choices ORDER BY created_at DESC,id DESC`,
    )
      .bind(before, before, beforeId, limit + 1)
      .all()
  ).results;
  const total = (
    await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM student_profiles",
    ).first()
  ).count;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    students: page.map((row) => ({
      id: row.id,
      firstName: row.first_name,
      lastName: row.last_name,
      email: row.email,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
      lastResetId: row.reset_id || null,
      academicPath: studentAcademicPath(row),
    })),
    total,
    limit,
    nextCursor: rows.length > limit ? last.created_at + ":" + last.id : null,
  };
}
