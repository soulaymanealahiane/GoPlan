import { hash } from "./feedback.mjs";
async function rosterHash(env, id, email) {
  const secret = env.GOPLAN_ROSTER_HMAC_KEY;
  if (typeof secret !== "string" || secret.length < 32)
    throw Object.assign(
      Error(
        "Configure the roster signing key before importing or using a university roster.",
      ),
      { status: 503 },
    );
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(JSON.stringify([id, email])),
  );
  return Array.from(new Uint8Array(mac), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
export const rosterMode = (env) => env.GOPLAN_ACCESS_MODE === "roster";
export const universityId = (env) =>
  String(env.GOPLAN_UNIVERSITY_ID || "").trim();
const admins = (env) =>
  String(env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
export async function emailAllowed(email, env) {
  if (!rosterMode(env)) return true;
  const normalized = String(email).trim().toLowerCase();
  if (admins(env).includes(normalized)) return true;
  const id = universityId(env);
  if (!id || !env.DB) return false;
  const lookup = (key) =>
    env.DB.prepare(
      "SELECT email_hash FROM university_access WHERE university_id=? AND email_hash=?",
    )
      .bind(id, key)
      .first();
  // Upgrade old one-way hashes when the student presents their email.
  const legacy = await hash(id + ":" + normalized);
  if (!env.GOPLAN_ROSTER_HMAC_KEY) return !!(await lookup(legacy));
  const keyed = await rosterHash(env, id, normalized);
  if (await lookup(keyed)) return true;
  const result = await env.DB.prepare(
    "UPDATE university_access SET email_hash=? WHERE university_id=? AND email_hash=?",
  )
    .bind(keyed, id, legacy)
    .run();
  return result.meta?.changes === 1 || !!(await lookup(keyed));
}
export function parseRoster(text, env) {
  if (typeof text !== "string" || text.length > 500000)
    throw Object.assign(Error("Use an email list smaller than 500 KB."), {
      status: 400,
    });
  const lines = text
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
    emails = new Set(),
    domains = String(env.GOPLAN_EMAIL_DOMAINS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    let email = lines[i].replace(/^"|"$/g, "").toLowerCase();
    if (i === 0 && /^(email|institutional_email)$/.test(email)) continue;
    if (
      email.length > 254 ||
      !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email) ||
      (domains.length && !domains.includes(email.split("@")[1]))
    )
      throw Object.assign(
        Error(
          "Invalid or non-institutional email at line " +
            (i + 1) +
            ". Use one email per line.",
        ),
        { status: 400 },
      );
    emails.add(email);
  }
  if (!emails.size || emails.size > 5000)
    throw Object.assign(Error("Provide between 1 and 5,000 approved emails."), {
      status: 400,
    });
  return [...emails];
}
export async function replaceRoster(text, env) {
  const id = universityId(env);
  if (!id)
    throw Object.assign(
      Error("Set the university ID before importing its approved students."),
      { status: 400 },
    );
  const emails = parseRoster(text, env),
    hashes = await Promise.all(emails.map((e) => rosterHash(env, id, e))),
    now = Date.now();
  // One atomic replacement; readers never see a partially loaded intake.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM university_access WHERE university_id=?").bind(
      id,
    ),
    env.DB.prepare(
      "INSERT INTO university_access(university_id,email_hash,updated_at) SELECT ?,value,? FROM json_each(?)",
    ).bind(id, now, JSON.stringify(hashes)),
  ]);
  return { universityId: id, count: hashes.length, updatedAt: now };
}
export async function appendRoster(text, env) {
  const id = universityId(env);
  if (!id)
    throw Object.assign(
      Error("Set the university ID before importing its approved students."),
      { status: 400 },
    );
  const emails = parseRoster(text, env),
    hashes = await Promise.all(emails.map((e) => rosterHash(env, id, e))),
    now = Date.now();
  // Add a cohort atomically. Existing access, plans and lifetime allowances are untouched.
  const result = await env.DB.prepare(
    "INSERT OR IGNORE INTO university_access(university_id,email_hash,updated_at) SELECT ?,value,? FROM json_each(?)",
  )
    .bind(id, now, JSON.stringify(hashes))
    .run();
  const summary = await rosterSummary(env);
  return {
    ...summary,
    added: result.meta?.changes || 0,
    submitted: hashes.length,
  };
}
export async function rosterSummary(env) {
  const id = universityId(env);
  const row = id
    ? await env.DB.prepare(
        "SELECT count(*) AS count,max(updated_at) AS updated_at FROM university_access WHERE university_id=?",
      )
        .bind(id)
        .first()
    : null;
  return {
    mode: rosterMode(env) ? "roster" : "demo",
    universityId: id,
    count: row?.count || 0,
    updatedAt: row?.updated_at || null,
  };
}
