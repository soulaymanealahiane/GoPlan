// @ts-check
/** @param {import('./academic-types').Course} c @param {{done:Set<string>,credits:number,same?:string[]}} state */
export function canPlace(c, { done, credits, same = [] }) {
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
  return { ok: blocked.length === 0, reasons: blocked };
}
