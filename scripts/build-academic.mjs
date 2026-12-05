import fs from "node:fs";
import { createHash } from "node:crypto";
import GUIDED from "../dist/guided-data.js";
import { applyProgramSheetPolicy } from "../dist/program-sheet-policy.js";
import { applyAcademicCorrections } from "../dist/academic-corrections.js";
const DATA = JSON.parse(
  fs.readFileSync(
    new URL("../data/academic/catalogue.json", import.meta.url),
    "utf8",
  ),
);
applyProgramSheetPolicy(DATA);
applyAcademicCorrections(DATA);
for (const x of GUIDED.supplementaryCourses || [])
  if (!DATA.courses[x.id] || DATA.courses[x.id].creditsProvisional)
    DATA.courses[x.id] = {
      code: x.id,
      title: x.title,
      credits: x.credits,
      source: x.source,
      prerequisiteText: x.prerequisiteStatus,
      rule: { all: [], any: [], coreq: [], minCredits: 0, review: true },
    };
for (const m of GUIDED.minors)
  for (const r of [
    ...m.requirements,
    ...(m.variants || []).flatMap((v) => v.requirements),
  ])
    for (const id of [r.courseCode, ...(r.allowedCourses || [])].filter(
      Boolean,
    ))
      if (!DATA.courses[id])
        DATA.courses[id] = {
          code: id,
          title: r.courseCode === id ? r.title : id + " · source-listed option",
          credits: r.credits,
          creditsProvisional: true,
          source: r.source,
          prerequisiteText:
            "Course is listed in the minor source; confirm its current course description, credits and prerequisites.",
          rule: { all: [], any: [], coreq: [], minCredits: 0, review: true },
        };

DATA.courses.INT4001 = {
  code: "INT4001",
  title: "Business internship fieldwork",
  credits: 0,
  source: { file: "aui academic catalogue.pdf", page: 263 },
  rule: {
    all: ["GBU3203", "ENG2302", "ACC3201"],
    any: ["FRN3210", "FRN3310"],
    coreq: [],
    minCredits: 0,
    review: true,
  },
  prerequisiteText:
    "Fieldwork stage before INT4301; preparation and French requirements apply. Confirm the registration sequence with SBA.",
};

delete DATA.version;
DATA.version =
  "aui-" +
  createHash("sha256").update(JSON.stringify(DATA)).digest("hex").slice(0, 16);
fs.writeFileSync(
  new URL("../dist/academic-data.js", import.meta.url),
  "export default " + JSON.stringify(DATA) + ";\n",
);
