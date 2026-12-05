import { readFile } from "node:fs/promises";

async function readModuleData(filename) {
  const text = await readFile(filename, "utf8");
  const start = text.indexOf("export default ");
  if (start < 0) throw Error("Missing data export in " + filename);
  return JSON.parse(
    text
      .slice(start + "export default ".length)
      .trim()
      .replace(/;$/, ""),
  );
}

export async function browserAcademicData(filename) {
  const academic = await readModuleData(filename);
  // Decisions depend on the structured rules for all course codes, including
  // transfer credit and electives outside the selected degree. Saved details
  // reference the source viewer for prose.
  for (const course of Object.values(academic.courses))
    delete course.description;
  for (const program of academic.programs)
    for (const override of Object.values(program.overrides || {}))
      delete override.description;
  return academic;
}

const displayFields = [
  "id",
  "name",
  "country",
  "description",
  "reason",
  "industries",
  "fields",
  "tags",
  "disciplines",
  "kind",
  "organizationType",
  "scheme",
  "sbaCoursesExcluded",
  "officialUrl",
  "website",
  "sourceUrl",
];
export async function browserOpportunityData(filename) {
  const reviewed = await readModuleData(filename);
  return Object.fromEntries(
    ["internships", "exchanges"].map((type) => [
      type,
      reviewed[type].map((record) =>
        Object.fromEntries(
          displayFields
            .filter((key) => Object.hasOwn(record, key))
            .map((key) => [key, record[key]]),
        ),
      ),
    ]),
  );
}

export const browserData = {
  name: "browser-data",
  setup(build) {
    build.onLoad(
      { filter: /[\\/](?:academic-data|opportunities)\.js$/ },
      async ({ path }) => {
        const data = path.endsWith("academic-data.js")
          ? await browserAcademicData(path)
          : await browserOpportunityData(path);
        return {
          contents: "export default " + JSON.stringify(data) + ";",
          loader: "js",
        };
      },
    );
  },
};
