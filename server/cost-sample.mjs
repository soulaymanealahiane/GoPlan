import { advise } from "./advisor.mjs";
import { approvedCorrections } from "./feedback.mjs";
import { reservePlatformBudget } from "./platform-budget.mjs";
import { reviewedOpportunityShortlist } from "./opportunity-recovery.mjs";
import { acceptAdvice } from "../src/journey-state.js";
import { editRoadmap } from "../src/roadmap-edit.js";
import { buildProposal } from "../src/workspace-flow.js";
import { replanSnapshot } from "../src/replanning.js";
import { priceMeasuredCall } from "./measured-provider-cost.mjs";
import {
  COST_SAMPLE_FIXTURES,
  COST_SAMPLE_STEPS,
  costSampleJourney,
  costSampleInput,
} from "./cost-sample-fixtures.mjs";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const json = (body, status = 200) => Response.json(body, { status, headers });
async function savedRecord(env, run, fixture, index) {
  const row = await env.DB.prepare(
    "SELECT response FROM service_calls WHERE id=?",
  )
    .bind(`cost-sample:${run}:${fixture}:${index}`)
    .first();
  return row?.response ? JSON.parse(row.response) : null;
}

// Reuse the measured router decision and initial roadmap, then replay completed
// specialist results through the actual browser transaction. Capture only the
// next request; replay never invokes a provider or changes a student's workspace.
async function savedGlobalInput(env, run, fixture, index, currentAdvice) {
  const base = fixture.replace(/-saved$/, "");
  const initial = await savedRecord(env, run, base, 9);
  const router = await savedRecord(env, run, base, 10);
  if (!initial || !router?.measurement.result?.route)
    throw Error("Complete the base roadmap and routing sample first.");
  const request = costSampleInput(base, 10, initial.journey).input
    .changeRequest;
  const previous = buildProposal(initial.journey);
  const prior = [];
  for (let i = 0; i < index; i++) {
    const row = await savedRecord(env, run, fixture, i);
    if (!row?.advice && !(currentAdvice && i === index - 1))
      throw Error("Complete the previous saved-roadmap sample first.");
    prior.push(currentAdvice && i === index - 1 ? currentAdvice : row.advice);
  }
  const captured = Symbol("next synthetic request");
  let cursor = 0,
    next;
  try {
    const result = await editRoadmap(
      previous,
      router.measurement.result.route,
      request,
      async (stage, journey, plan, term) => {
        if (cursor < index) return prior[cursor++];
        next = {
          stage,
          kind: "global",
          journey: structuredClone(journey),
          editing: { plan, currentTerm: term },
          input: {
            ...journey,
            stage,
            flowVersion: 5,
            ...(plan ? { plan: replanSnapshot(plan), currentTerm: term } : {}),
          },
        };
        throw captured;
      },
    );
    return {
      complete: true,
      verification: {
        kind: result.kind,
        summary: result.update?.summary || result.summary,
      },
    };
  } catch (error) {
    if (error !== captured) throw error;
    return next;
  }
}
async function equalSecret(a, b) {
  const hash = (s) =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  return (
    new Uint8Array(x).reduce((n, v, i) => n | (v ^ new Uint8Array(y)[i]), 0) ===
    0
  );
}

// Disabled unless a short-lived secret is explicitly configured. Fixed synthetic
// cases only; no supplied prompts, account records or student allowances are used.
// Durable receipts prevent a retry or a second isolate from buying a sample twice.
export async function costSampleEndpoint(request, env, options = {}) {
  const expires = Date.parse(env.GOPLAN_COST_SAMPLE_EXPIRES || "");
  if (
    !env.GOPLAN_COST_SAMPLE_TOKEN ||
    !Number.isFinite(expires) ||
    expires <= Date.now() ||
    expires > Date.now() + 86400000
  )
    return json({ error: "Not found." }, 404);
  const auth = request.headers.get("Authorization") || "";
  if (!(await equalSecret(auth, "Bearer " + env.GOPLAN_COST_SAMPLE_TOKEN)))
    return json({ error: "Not found." }, 404);
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  if (
    request.headers.get("Origin") ||
    !request.headers.get("Content-Type")?.startsWith("application/json")
  )
    return json({ error: "Use the measurement client." }, 403);
  const raw = await request.text();
  if (raw.length > 100) return json({ error: "Invalid sample." }, 400);
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid sample." }, 400);
  }
  const { fixture, index } = data || {};
  const run = new Date(expires).toISOString();
  if (fixture === "settle" && index === 0 && Object.keys(data).length === 2) {
    const rows = (
      await env.DB.prepare(
        "SELECT id,response FROM service_calls WHERE id LIKE ?",
      )
        .bind(`cost-sample:${run}:%`)
        .all()
    ).results;
    let settled = 0,
      retainedCents = 0;
    for (const row of rows) {
      if (!row.response) continue;
      const sample = JSON.parse(row.response).measurement;
      const costs = sample.providerCalls.map(priceMeasuredCall);
      // Ambiguous transports keep the original full reserve. Never change
      // customer reservations, receipt counts, or any student entitlement.
      if (costs.some((c) => c.uncertainUpperUsd)) continue;
      const cents = Math.ceil(costs.reduce((n, c) => n + c.usd, 0) * 100);
      const result = await env.DB.prepare(
        "UPDATE ai_reservations SET cents=? WHERE id=? AND owner LIKE ?",
      )
        .bind(cents, row.id, `cost-sample:${run}:%`)
        .run();
      settled += result.meta?.changes || 0;
      retainedCents += cents;
    }
    return json({ settled, retainedCents });
  }
  const saved = typeof fixture === "string" && fixture.endsWith("-saved");
  const research = typeof fixture === "string" && fixture.endsWith("-research");
  const baseFixture = saved
    ? fixture.slice(0, -6)
    : research
      ? fixture.slice(0, -9)
      : fixture;
  if (
    !COST_SAMPLE_FIXTURES.includes(baseFixture) ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= (saved ? 4 : research ? 1 : COST_SAMPLE_STEPS.length) ||
    Object.keys(data).some((k) => !["fixture", "index"].includes(k))
  )
    return json({ error: "Invalid sample." }, 400);
  const id = `cost-sample:${run}:${fixture}:${index}`;
  const existing = await env.DB.prepare(
    "SELECT state,response FROM service_calls WHERE id=?",
  )
    .bind(id)
    .first();
  if (existing)
    return existing.response
      ? json({ ...JSON.parse(existing.response).measurement, cached: true })
      : json(
          { error: "Sample is already running; do not start a new sample." },
          409,
        );
  let journey = costSampleJourney(fixture);
  if (index && !saved) {
    const previous = await env.DB.prepare(
      "SELECT response FROM service_calls WHERE id=?",
    )
      .bind(`cost-sample:${run}:${fixture}:${index - 1}`)
      .first();
    if (!previous?.response)
      return json({ error: "Complete the previous sample first." }, 409);
    journey = JSON.parse(previous.response).journey;
  }
  let prepared;
  try {
    prepared = saved
      ? await savedGlobalInput(env, run, fixture, index)
      : costSampleInput(fixture, index, journey);
    if (research) {
      const initial = await savedRecord(env, run, baseFixture, 9);
      if (!initial) throw Error("Complete the base roadmap first.");
      prepared = {
        stage: "targets",
        kind: "research",
        journey: initial.journey,
        input: {
          ...initial.journey,
          stage: "targets",
          flowVersion: 5,
          researchOnly: true,
        },
      };
    }
  } catch (error) {
    return json({ error: error.message }, 409);
  }
  if (prepared.complete)
    return json({
      run,
      fixture,
      index,
      stage: "complete",
      kind: "global",
      outcome: "skipped",
      durationMs: 0,
      providerCalls: [],
      events: [],
      verification: prepared.verification,
    });
  const { input, stage, kind, section, journey: next, editing } = prepared;
  const owner = `cost-sample:${run}:${fixture}:${kind}`;
  const reserved = await env.DB.prepare(
    "INSERT OR IGNORE INTO service_calls(id,action_id,owner,state,created_at) VALUES(?,?,?,'running',?)",
  )
    .bind(id, `cost-sample:${run}`, owner, Date.now())
    .run();
  if (reserved.meta?.changes !== 1)
    return json({ error: "Sample already reserved." }, 409);
  const measurement = {
    run,
    fixture,
    index,
    stage,
    kind,
    section,
    startedAt: new Date().toISOString(),
    providerCalls: [],
    events: [],
  };
  let platformReservation;
  const fetcher = async (url, init) => {
    const origin = new URL(url).origin;
    const provider = [
      "https://api.openai.com",
      "https://api.typesafe.ai",
    ].includes(origin);
    if (!provider) return (options.fetcher || fetch)(url, init);
    platformReservation ??= reservePlatformBudget(env, owner, id);
    await platformReservation;
    const body = JSON.parse(init.body);
    const call = {
      provider: origin.includes("typesafe") ? "jev" : "openai",
      model: body.model,
      phase: String(url).endsWith("/input_tokens")
        ? "token-count"
        : body.tools
          ? "web-search"
          : "generation",
      startedAt: new Date().toISOString(),
    };
    measurement.providerCalls.push(call);
    const start = Date.now();
    try {
      const response = await (options.fetcher || fetch)(url, init);
      call.httpStatus = response.status;
      try {
        const payload = await response.clone().json();
        call.model = payload.model || body.model;
        call.usage = payload.usage || null;
        call.countedInputTokens = payload.input_tokens;
        call.searches =
          payload.output?.filter((x) => x.type === "web_search_call").length ||
          0;
        call.errorCode = payload.error?.code;
      } catch {
        call.bodyUnreadable = true;
      }
      return response;
    } catch (error) {
      call.transportError = error.name;
      throw error;
    } finally {
      call.durationMs = Date.now() - start;
    }
  };
  const started = Date.now();
  let advice;
  try {
    const corrections = await approvedCorrections(env);
    let result;
    try {
      result = await (options.adviser || advise)(
        input,
        {
          ...env,
          GOPLAN_REVIEWED_CORRECTIONS: corrections,
          GOPLAN_SERVICE_ACTION_KIND: kind,
          GOPLAN_PROVIDER_OBSERVER: (event) => measurement.events.push(event),
        },
        fetcher,
      );
    } catch (error) {
      if (stage !== "targets" || kind !== "initial") throw error;
      result = reviewedOpportunityShortlist(input, {
        reasonCode: error.name === "TimeoutError" ? "timeout" : "provider",
      });
    }
    advice = result;
    if (stage !== "change" && result.kind !== "research")
      acceptAdvice(next, stage, result, editing);
    if (saved) {
      const progress = await savedGlobalInput(
        env,
        run,
        fixture,
        index + 1,
        result,
      );
      if (progress.complete) measurement.verification = progress.verification;
    }
    measurement.result = {
      source: result.source,
      model: result.model,
      kind: result.kind,
      recovery: result.recovery,
      questions: result.questions?.length || 0,
      route: stage === "change" ? result : undefined,
      researchStatus: result.research?.status,
    };
    measurement.outcome =
      result.kind === "clarify"
        ? "clarification"
        : measurement.verification &&
            measurement.verification.kind !== "updated"
          ? "not-applied"
          : "success";
  } catch (error) {
    measurement.outcome = "error";
    measurement.error = {
      code: error.code || error.name,
      message: error.message,
    };
  }
  measurement.durationMs = Date.now() - started;
  await env.DB.prepare(
    "UPDATE service_calls SET state='complete', response=?,status=200 WHERE id=?",
  )
    .bind(JSON.stringify({ journey: next, advice, measurement }), id)
    .run();
  return json(measurement);
}
