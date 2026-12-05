import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import O from "../src/opportunities.js";
import { DATA } from "../src/shared/planner.js";
import { availableTargets, canonicalTargetKeys } from "../server/advisor.mjs";
import { rankOpportunityTargets } from "../src/opportunity-matching.js";
import { detectCompanySpecialisms } from "../src/company-specialisms.js";
const addition = JSON.parse(
    fs.readFileSync("data/guidance/companies-expansion-v15.json"),
  ),
  hash = (x) =>
    crypto.createHash("sha256").update(JSON.stringify(x)).digest("hex");
assert.equal(addition.internships.length, 93);
assert.equal(O.internships.length, 185);
assert.equal(O.exchanges.length, 38);
assert.equal(
  hash(O.exchanges.map(({ reviewedAt, ...record }) => record)),
  "9598f0d18554280756392fb7d9c54d1e11db57e93f94e72d62e78a098a3c2de0",
  "AUI exchange records and restrictions must remain exactly unchanged",
);
const keys = new Set(),
  validPrograms = new Set(DATA.programs.map((p) => p.id));
for (const t of O.internships)
  for (const key of ["id:" + t.id, ...canonicalTargetKeys(t)]) {
    assert.ok(!keys.has(key), "No alias inflation: " + key);
    keys.add(key);
  }
for (const t of addition.internships) {
  assert.equal(t.country, "Morocco");
  assert.ok(
    t.moroccoEvidence && t.reason && t.tags.length && t.programs.length,
  );
  assert.ok(t.programs.every((p) => validPrograms.has(p)));
  assert.equal(t.fitIsInference, true);
  assert.equal(t.selectionProbabilityKnown, false);
  assert.match(t.availability, /must be confirmed/);
  assert.ok(t.sources.length);
  assert.ok(
    t.sources.every(
      (s) =>
        s.primary &&
        s.checkedAt === "2026-11-07" &&
        new URL(s.url).protocol === "https:",
    ),
  );
  assert.ok(
    ["established", "startup", "scaleup", "unknown"].includes(
      t.organizationType,
    ),
  );
  if (t.organizationType !== "unknown") assert.ok(t.organizationTypeBasis);
}
const oldCounts = {
  BSCSC: 72,
  BACS: 59,
  BAIS: 31,
  BSESS: 43,
  BSGE: 52,
  BSRESE: 35,
  BSEMS: 71,
  BBA: 89,
};
for (const [program, old] of Object.entries(oldCounts))
  assert.ok(
    availableTargets("internships", { program }).length > old,
    program + " must gain supported choices",
  );
const candidates = [
  { id: "bank", name: "Bank", industries: ["finance"], fields: ["banking"] },
  {
    id: "insurer",
    name: "Insurer",
    industries: ["finance"],
    fields: ["insurance", "actuarial"],
  },
  {
    id: "auditor",
    name: "Auditor",
    industries: ["finance"],
    fields: ["accounting", "audit"],
  },
  {
    id: "payments",
    name: "Payments",
    industries: ["finance"],
    fields: ["payments", "fintech"],
  },
  {
    id: "investment",
    name: "Investment",
    industries: ["finance"],
    fields: ["investment", "asset-management"],
  },
];
for (const [goal, id] of [
  ["Insurance claims and actuarial work", "insurer"],
  ["Payment processing and digital wallets", "payments"],
  ["Accounting and audit", "auditor"],
  ["Banking and bank services", "bank"],
  ["Investment and portfolio management", "investment"],
]) {
  const request = {
      profile: { program: "BBA", track: "FIN" },
      questionnaire: { ambitions: goal },
    },
    first = rankOpportunityTargets(candidates, request, "internships");
  assert.equal(first[0].id, id, goal);
  assert.deepEqual(
    rankOpportunityTargets([...candidates].reverse(), request, "internships"),
    first,
    "Stable ordering independent of input order",
  );
  assert.ok(first[0].matchSpecialisms.length);
}
assert.ok(
  !detectCompanySpecialisms(
    "quality assurance for software publishing",
  ).includes("insurance"),
);
assert.ok(
  !detectCompanySpecialisms("software publisher").includes("journalism"),
);
assert.ok(
  !detectCompanySpecialisms("hospital healthcare clinic").includes(
    "hospitality",
  ),
);
for (const [program, goal, specialism, count] of [
  [
    "BACS",
    "Tourism hospitality hotels and customer experience",
    "hospitality",
    4,
  ],
  ["BSGE", "Aerospace manufacturing machining components", "aerospace", 4],
]) {
  const results = rankOpportunityTargets(
    availableTargets("internships", { program }),
    { profile: { program }, questionnaire: { ambitions: goal } },
    "internships",
    { limit: 5 },
  );
  assert.ok(
    results
      .slice(0, count)
      .every((r) => r.matchSpecialisms.includes(specialism)),
    goal +
      ": generic sector diversity must not displace the supported specialist choices",
  );
}
const exchangeScores = rankOpportunityTargets(
  candidates,
  { profile: {}, questionnaire: { ambitions: "Insurance" } },
  "exchanges",
);
assert.ok(
  exchangeScores.every((r) => !Object.hasOwn(r, "matchSpecialisms")),
  "Company-specific scoring must not alter exchange logic",
);
console.log(
  "Passed185 canonical sourced employer targets,93 additions, all-degree coverage increases, exact unchanged38-institution AUI pool, specialist finance matching, deterministic ordering and ambiguous-keyword guards.",
);
