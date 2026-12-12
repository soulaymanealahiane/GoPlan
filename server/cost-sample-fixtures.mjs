import { newJourney } from "../src/guidance.js";
import { synchronizeGoal } from "../src/journey-state.js";

export const COST_SAMPLE_FIXTURES = ["software", "business"];
export const COST_SAMPLE_STEPS = [
  ["direction", "initial"],
  ["direction", "stage"],
  ["courses", "initial"],
  ["courses", "stage"],
  ["targets", "initial", "companies"],
  ["targets", "stage", "companies"],
  ["targets", "initial", "exchanges"],
  ["targets", "stage", "exchanges"],
  ["pace", "initial"],
  ["pace", "stage"],
  ["change", "global"],
  ["direction", "global"],
  ["courses", "global"],
  ["targets", "global"],
  ["pace", "global"],
];

export function costSampleJourney(fixture) {
  const j = newJourney();
  j.background =
    "I am finishing high school and starting my first undergraduate semester at AUI.";
  j.level = "undergraduate";
  j.preferredDegree = "undecided";
  j.questionnaire = {
    ambitions:
      fixture === "software"
        ? "Build useful fraud-detection software for small Moroccan businesses."
        : "Work in corporate finance and investment analysis for Moroccan businesses.",
    activities:
      fixture === "software"
        ? "I enjoy programming software and investigating data."
        : "I enjoy analysing financial statements, valuing companies and explaining investment decisions.",
    strengths:
      fixture === "software"
        ? "Mathematics, programming and practical projects."
        : "Mathematics, accounting, presentations and working with a team.",
    industries:
      fixture === "software"
        ? "Digital payments and financial technology."
        : "Banking and corporate finance.",
    priorities:
      "Practical skills, stable career options and a useful professional portfolio.",
    entrepreneurship:
      "Work in a professional team first, then consider starting a business.",
    automation: "Learn to use AI with strong security and human judgement.",
    constraints:
      "A normal workload with summer courses is fine. Keep graduation close to four years.",
  };
  synchronizeGoal(j);
  return j;
}

export function costSampleInput(fixture, index, journey) {
  const [stage, kind, section] = COST_SAMPLE_STEPS[index];
  const j = structuredClone(journey);
  j.refinements ||= {};
  j.refinements[stage] = "";
  if (kind === "initial" && stage === "targets")
    j.refinements.targets =
      section === "exchanges"
        ? "Choose exchange destinations and preserve the company recommendations."
        : "Choose company recommendations.";
  if (kind === "stage") {
    j.refinements[stage] = {
      direction:
        fixture === "software"
          ? "Keep my computer science degree. Prioritize software engineering, with a business administration minor if supported."
          : "Keep my business administration degree. Prioritize finance with marketing as a second concentration if supported.",
      courses:
        "Replace eligible AI course suggestions with options that give me stronger practical data analysis skills. Preserve my degree and focus.",
      targets:
        section === "companies"
          ? "Change companies only. Preserve exchange destinations. Find Moroccan fintech startups and scaleups where I could build practical experience."
          : "Change exchange destinations only. Preserve companies. Prefer destinations in Europe with English-taught courses relevant to my degree.",
      pace: "Keep my degree and course choices. Aim for five courses in regular semesters and at most two in summer, without an overload.",
    }[stage];
    if (stage === "courses") j.agentChoices = { ...j.profile.choices };
  }
  if (kind === "global") {
    const request =
      fixture === "software"
        ? "Change my academic direction to a Bachelor of Business Administration focused on finance and marketing. My new goal is corporate financial analysis and presenting investment decisions. Rebuild my courses, companies, exchanges and semester roadmap for this new direction."
        : "Change my academic direction to a Bachelor of Science in Computer Science focused on software engineering with a business administration minor. My new goal is building reliable financial software. Rebuild my courses, companies, exchanges and semester roadmap for this new direction.";
    j.changeRequest = request;
    j.refinements[stage] = stage === "direction" ? request : "";
  }
  return {
    journey: j,
    input: { ...j, stage, flowVersion: 5, acceleratedEligible: false },
    stage,
    kind,
    section,
  };
}
