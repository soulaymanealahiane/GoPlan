import { REQUEST_BUDGET_USD } from "./request-policy.mjs";
import { rosterMode } from "./university-access.mjs";

// Reserve one whole recommendation before contacting a provider. Retain the
// reservation when a transport fails or a Worker stops mid-request.
export async function reservePlatformBudget(
  env,
  owner,
  receipt,
  now = new Date(),
) {
  const cents = Math.ceil(REQUEST_BUDGET_USD * 100);
  const limit = Number(env.GOPLAN_MONTHLY_AI_CENTS ?? 1000);
  const demoLimit = Number(env.GOPLAN_DEMO_AI_REQUESTS ?? 10);
  const unavailable = () =>
    Object.assign(
      Error("AI recommendations are unavailable. You can continue manually."),
      { status: 503, code: "PLATFORM_BUDGET", retryable: false },
    );
  if (
    !Number.isSafeInteger(limit) ||
    limit < cents ||
    !Number.isSafeInteger(demoLimit) ||
    demoLimit < 0
  )
    throw unavailable();
  const month = now.toISOString().slice(0, 7);
  try {
    const result = await env.DB.prepare(
      "INSERT INTO ai_reservations(id, owner, month, cents) SELECT ?, ?, ?, ? " +
        "WHERE (SELECT COALESCE(SUM(cents),0) FROM ai_reservations WHERE month=?) <= ? " +
        "AND (? OR (SELECT COUNT(*) FROM ai_reservations WHERE owner=?) < ?)",
    )
      .bind(
        receipt,
        owner,
        month,
        cents,
        month,
        limit - cents,
        Number(rosterMode(env)),
        owner,
        demoLimit,
      )
      .run();
    if (result.meta?.changes === 1) return;
  } catch {}
  throw unavailable();
}
