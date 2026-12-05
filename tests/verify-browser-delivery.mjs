import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import catalogue from "../src/academic-data.js";
import opportunities from "../src/opportunities.js";
import {
  browserAcademicData,
  browserOpportunityData,
} from "../scripts/browser-data.mjs";
import { sourcePageResponse } from "../server/source-pages.mjs";

const fromSource = (filename) =>
  fileURLToPath(new URL("../src/" + filename, import.meta.url));
const browser = await browserAcademicData(fromSource("academic-data.js"));
assert.equal(browser.version, catalogue.version);
assert.deepEqual(Object.keys(browser.courses), Object.keys(catalogue.courses));
for (const [id, { description, ...record }] of Object.entries(
  catalogue.courses,
)) {
  assert.deepEqual(browser.courses[id], record, id);
}
assert.ok(
  JSON.stringify(browser).length < JSON.stringify(catalogue).length * 0.65,
  "Preserve the initial browser size reduction.",
);

const cards = await browserOpportunityData(fromSource("opportunities.js"));
for (const type of ["internships", "exchanges"]) {
  assert.deepEqual(
    cards[type].map((target) => target.id),
    opportunities[type].map((target) => target.id),
  );
  for (const [i, target] of cards[type].entries()) {
    const canonical = opportunities[type][i];
    for (const key of [
      "country",
      "industries",
      "fields",
      "tags",
      "disciplines",
      "scheme",
      "sourceUrl",
      "description",
      "reason",
      "officialUrl",
      "sbaCoursesExcluded",
    ]) {
      assert.deepEqual(target[key], canonical[key], target.id + " " + key);
    }
  }
}

const filename = "Course sequence & credits.pdf";
const fixture = {
  [filename]: ["First page", { text: "Selected page" }, "Last page"],
};
const load = async () => fixture;
const request = (file, page, method = "GET") =>
  new Request(
    "https://example.invalid/academic-source?" +
      new URLSearchParams({ file, page }),
    { method },
  );
assert.deepEqual(
  await (await sourcePageResponse(request(filename, "2"), load)).json(),
  { page: 2, pageCount: 3, text: "Selected page" },
);
assert.equal(
  (await (await sourcePageResponse(request(filename, "1000"), load)).json())
    .page,
  3,
);
assert.equal(
  (await (await sourcePageResponse(request(filename, "2.5"), load)).json())
    .page,
  1,
);
assert.equal(
  (await sourcePageResponse(request("__proto__", "1"), load)).status,
  404,
);
assert.equal(
  (await sourcePageResponse(request(filename, "1", "HEAD"), load)).body,
  null,
);
assert.equal(
  (await sourcePageResponse(request(filename, "1", "POST"), load)).status,
  405,
);
