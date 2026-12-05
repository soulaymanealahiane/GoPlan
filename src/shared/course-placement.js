// @ts-check
import institution from "../institution.json" with { type: "json" };
import { followsSeason } from "./term-sequence.js";

/** @param {{code?:string}} course */
export const isFieldwork = (course) =>
  institution.fieldwork.includes(course.code ?? "");
/** @param {import('./academic-types.js').Course} course */
export const isFinalCourse = (course) =>
  !!course.rule.finalTerm || institution.finalCourses.includes(course.code);

/** @typedef {import('./academic-types.js').Term} Term */
/** @typedef {{term:Term,previous?:Term,internshipYear?:number,internshipOnly?:boolean,finalTermId?:string,summerClassroom?:boolean,offering?:{allowed:boolean,reason:string}}} Placement */
/** @param {import('./academic-types.js').Course} c @param {{done:Set<string>,credits:number,same?:string[], placement?: Placement}} state */
export function canPlace(c, { done, credits, same = [], placement }) {
  const rule = c.rule,
    blocked = [];
  if (rule.all.some((id) => !done.has(id)))
    blocked.push(
      "Earlier prerequisites: " +
        rule.all.filter((id) => !done.has(id)).join(", "),
    );
  if (rule.any.length && !rule.any.some((id) => done.has(id)))
    blocked.push("Earlier prerequisite: one of " + rule.any.join(" / "));
  if (rule.coreq.some((id) => !done.has(id) && !same.includes(id)))
    blocked.push(
      "Earlier or simultaneous corequisites: " +
        rule.coreq
          .filter((id) => !done.has(id) && !same.includes(id))
          .join(", "),
    );
  if (credits < rule.minCredits)
    blocked.push("Requires " + rule.minCredits + " earlier credits");
  if (
    rule.minProgramCourses &&
    (rule.programCourseCodes || []).filter((id) => done.has(id)).length <
      rule.minProgramCourses
  )
    blocked.push(
      "Requires " + rule.minProgramCourses + " earlier program courses",
    );

  const issues = blocked.map((message) => ({ kind: "prerequisite", message }));
  if (placement) {
    const {
      term,
      previous,
      internshipYear,
      internshipOnly,
      summerClassroom,
      offering,
      finalTermId,
    } = placement;
    const add = (/** @type {string} */ message) =>
      issues.push({ kind: "placement", message });
    const fieldwork = isFieldwork(c);
    if (offering && !offering.allowed) add(offering.reason);
    if (c.offeredTerms && !c.offeredTerms.includes(term.season))
      add("Source-based placement: " + c.offeredTerms.join(" / "));
    if (
      fieldwork &&
      (term.season !== "Summer" ||
        (internshipYear != null && term.year < internshipYear))
    )
      add("Fieldwork requires the internship summer or a later summer");
    if (internshipOnly && !fieldwork)
      add("This semester is reserved for internship fieldwork");
    if (summerClassroom === false && term.season === "Summer" && !fieldwork)
      add("Summer classroom study is disabled in this plan");
    if (
      isFinalCourse(c) &&
      (term.season === "Summer" || (finalTermId && term.id !== finalTermId))
    )
      add("This course belongs in the last regular semester");
    if (
      rule.previousId &&
      (!previous?.courses.includes(rule.previousId) ||
        !followsSeason(previous.season, previous, term))
    )
      add("This course must immediately follow its first registration term");
    else if (!followsSeason(rule.previousSeason, previous, term))
      add(
        "This course must immediately follow the required " +
          rule.previousSeason +
          " term",
      );
  }
  return {
    ok: issues.length === 0,
    issues,
    reasons: issues.map((issue) => issue.message),
  };
}

/** @param {{season:string}} term @param {{count:number,credits:number}} cap
 * @param {{loadCredits?:number,credits?:number,lab?:boolean}[]} courses
 * @param {{loadCredits?:number,credits?:number}[]} [registrations]
 */
export function termLoadIssues(term, cap, courses, registrations = []) {
  const credits = [...courses, ...registrations].map(
    (course) => course.loadCredits ?? course.credits ?? 0,
  );
  const reasons = [];
  if (
    credits.filter((value) => value > 0).length > cap.count ||
    credits.reduce((total, value) => total + value, 0) > cap.credits
  )
    reasons.push(
      `load exceeds ${cap.count} courses / ${cap.credits} credits, including recorded current registrations`,
    );
  if (
    term.season === "Summer" &&
    courses.filter((course) => course.lab).length > 1
  )
    reasons.push(
      "more than one laboratory course needs a separate eligibility review",
    );
  return reasons;
}
