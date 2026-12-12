import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { priceMeasuredCall } from "../server/measured-provider-cost.mjs";
export { priceMeasuredCall };

export function summarizeMeasurement(report) {
  const rows = report.samples.map((s) => {
    const paid = s.providerCalls.filter((c) => c.phase !== "token-count");
    return {
      fixture: s.fixture,
      index: s.index,
      stage: s.stage,
      kind: s.kind,
      section: s.section || "",
      outcome: s.outcome,
      durationMs: s.durationMs,
      resultSource: s.result?.source || "",
      recovery: s.result?.recovery || "",
      error: s.error?.code || "",
      jevCalls: paid.filter((c) => c.provider === "jev").length,
      solCalls: paid.filter((c) => c.model?.startsWith("gpt-6.1-sol")).length,
      lunaCalls: paid.filter((c) => c.model?.startsWith("gpt-6-luna")).length,
      searches: paid.reduce((n, c) => n + (c.searches || 0), 0),
      inputTokens: paid.reduce((n, c) => n + (c.usage?.input_tokens || 0), 0),
      outputTokens: paid.reduce((n, c) => n + (c.usage?.output_tokens || 0), 0),
      usd: paid.reduce((n, c) => n + priceMeasuredCall(c).usd, 0),
      coldCacheUsd: paid.reduce(
        (n, c) =>
          n +
          priceMeasuredCall(
            c.provider === "openai" && c.usage
              ? {
                  ...c,
                  usage: {
                    ...c.usage,
                    input_tokens_details: {
                      cache_write_tokens: c.usage.input_tokens,
                    },
                  },
                }
              : c,
          ).usd,
        0,
      ),
      uncertainUpperUsd: paid.reduce(
        (n, c) => n + priceMeasuredCall(c).uncertainUpperUsd,
        0,
      ),
      fallbacks: s.events
        .filter((e) => e.outcome === "fallback")
        .map((e) => e.reason)
        .join(";"),
    };
  });
  const packages = ["software", "business"].map((fixture) => {
    const saved = rows.filter(
      (r) => r.fixture === fixture + "-saved" && r.outcome !== "skipped",
    );
    const group = rows
      .filter((r) => r.fixture === fixture && (!saved.length || r.index <= 10))
      .concat(saved);
    const sum = (key) => group.reduce((n, r) => n + r[key], 0);
    const cost = sum("usd");
    return {
      fixture,
      requests: group.length,
      successes: group.filter((r) => r.outcome === "success").length,
      errors: group.filter((r) => r.outcome === "error").length,
      usd: cost,
      savedRoadmapVerified: report.samples.some(
        (s) =>
          s.fixture === fixture + "-saved" &&
          s.verification?.kind === "updated",
      ),
      coldCacheUsd: sum("coldCacheUsd"),
      uncertainUpperUsd: sum("uncertainUpperUsd"),
      bufferedUsd: cost * 1.25,
      quotedRevenueUsd: 0.44,
      contributionBeforeOtherCostsUsd: 0.44 - cost,
      bufferedContributionBeforeOtherCostsUsd: 0.44 - cost * 1.25,
      jevCalls: sum("jevCalls"),
      solCalls: sum("solCalls"),
      lunaCalls: sum("lunaCalls"),
      searches: sum("searches"),
      durationMs: sum("durationMs"),
      byPhase: Object.fromEntries(
        ["initial", "stage", "global"].map((kind) => [
          kind,
          group.filter((r) => r.kind === kind).reduce((n, r) => n + r.usd, 0),
        ]),
      ),
    };
  });
  return {
    generatedAt: new Date().toISOString(),
    sourceCommit: report.sourceCommit,
    run: report.run,
    packages,
    totalExperimentUsd: rows.reduce((n, r) => n + r.usd, 0),
    research: rows.filter((r) => r.kind === "research"),
    rows,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const input = path.resolve(
    process.argv[2] ||
      `.sites-runtime/cost-measurement-${new Date().toISOString().slice(0, 10)}.json`,
  );
  const report = JSON.parse(fs.readFileSync(input, "utf8"));
  const summary = summarizeMeasurement(report);
  const base = input.replace(/\.json$/, "");
  fs.writeFileSync(
    base + "-summary.json",
    JSON.stringify(summary, null, 2) + "\n",
  );
  const columns = Object.keys(summary.rows[0] || {});
  const csv = (value) => JSON.stringify(String(value ?? ""));
  fs.writeFileSync(
    base + ".csv",
    [
      columns.map(csv).join(","),
      ...summary.rows.map((r) => columns.map((k) => csv(r[k])).join(",")),
    ].join("\n") + "\n",
  );
  console.log(JSON.stringify(summary.packages, null, 2));
}
