import institution from "./institution.json" with { type: "json" };
// Explicit school-dependent prerequisites from the supplied November 2025 BBA sheet, p4.
export const BUSINESS_SOURCE = institution.schoolPrerequisites.source;
export function describeRule(rule) {
  const parts = [];
  if (rule.all?.length) parts.push("Complete " + rule.all.join(" and "));
  if (rule.any?.length) parts.push("complete one of " + rule.any.join(" / "));
  if (rule.coreq?.length)
    parts.push("complete or take concurrently: " + rule.coreq.join(" and "));
  if (rule.minCredits) parts.push(rule.minCredits + " earned credits required");
  if (rule.finalTerm) parts.push("take in the final regular semester");
  return parts.length
    ? parts.join("; ") + "."
    : "No additional prerequisite listed in this program rule.";
}
export function businessRule(program, code) {
  const policy = institution.schoolPrerequisites;
  const school = institution.schools[program];
  if (policy.sharedCourseCodes.includes(code))
    return policy.bySchool[school] ?? null;
  return policy.byProgram[program]?.[code] ?? null;
}
