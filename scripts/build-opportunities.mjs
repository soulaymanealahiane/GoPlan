import fs from "node:fs";
const input = new URL("../data/guidance/opportunities.json", import.meta.url);
const output = new URL("../dist/opportunities.js", import.meta.url);
const reviewed = JSON.parse(fs.readFileSync(input, "utf8"));
for (const records of [reviewed.internships, reviewed.exchanges]) {
  const ids = new Set();
  for (const { id, reviewedAt } of records) {
    if (!id || ids.has(id) || !/^\d{4}-\d{2}-\d{2}$/.test(reviewedAt))
      throw Error("Missing review date or duplicate opportunity: " + id);
    ids.add(id);
  }
}
fs.writeFileSync(
  output,
  "// Reviewed primary-source evidence. Rebuild with node scripts/build-opportunities.mjs\nexport default " +
    JSON.stringify(reviewed) +
    ";\n",
);
