import institution from "./institution.json" with { type: "json" };
import { canPlace } from "./course-placement.js";
import { followsSeason } from "./term-sequence.js";
import DATA from "./academic-data.js";
import { sheetRule } from "./program-sheet-policy.js";
import { correctedCourse } from "./academic-corrections.js";
import GUIDED from "./guided-data.js";
import { withMinor, selectedMinor } from "./minors.js";
import { withSecondFocus } from "./second-focus.js";
import {
  normalizeDegreeSelection,
  degreeSelectionIssues,
} from "./degree-policy.js";
import { courseOptions, requiredCourseChoice } from "./course-options.js";
import {
  allocatePrerequisiteSlots,
  uncoveredPrerequisites,
  isFreeSlot,
} from "./prerequisite-slots.js";
import {
  businessRule,
  BUSINESS_SOURCE,
  describeRule,
} from "./program-rules.js";
import {
  normalizeScheduling,
  courseAvailability,
} from "./course-availability.js";
export { DATA };
export const DEFAULT_PROFILE = {
  name: "",
  program: "BSCSC",
  track: "SE",
  pace: "balanced",
  gpa: "",
  summers: true,
  exchange: false,
  startYear: 2026,
  lc: 0,
  priorCodes: [],
  choices: {},
};
export const code = (s) =>
  String(s || "")
    .replace(/\s/g, "")
    .toUpperCase();
export const programFor = (p) =>
  DATA.programs.find((x) => x.id === p.program) || DATA.programs[0];
export const creditsOf = (cs) => cs.reduce((n, c) => n + (c?.credits || 0), 0);
export const label = (t) =>
  t.id === "pending"
    ? "Needs placement"
    : t.id === "prior"
      ? "Completed before this plan"
      : `${t.season} ${t.year}`;
export function normalizeProfile(raw = {}) {
  const p = { ...DEFAULT_PROFILE, ...raw },
    program = programFor(p);
  p.program = program.id;
  p.track = program.tracks.some((t) => t.id === p.track)
    ? p.track
    : program.tracks[0]?.id || "";
  p.confirmedFrenchInternshipPlacement =
    p.confirmedFrenchInternshipPlacement === true;
  p.name = String(p.name || "").slice(0, 40);
  p.startYear = Math.max(2000, Math.min(2040, Number(p.startYear) || 2026));
  const legacyFast = raw.pace === "accelerated";
  p.regularCourses =
    program.level === "graduate"
      ? 4
      : [5, 6].includes(Number(raw.regularCourses))
        ? Number(raw.regularCourses)
        : legacyFast
          ? 6
          : 5;
  p.summerCourses =
    program.level === "graduate"
      ? 2
      : [2, 3].includes(Number(raw.summerCourses))
        ? Number(raw.summerCourses)
        : legacyFast
          ? 3
          : 2;
  p.pace = p.regularCourses === 6 ? "accelerated" : "balanced";
  p.gpa = p.gpa === "" ? "" : Math.max(0, Math.min(4, Number(p.gpa) || 0));
  p.lc = [0, 1, 2].includes(+p.lc) ? +p.lc : 0;
  p.summers = p.summers === true;
  p.exchange = p.exchange === true;
  p.priorCodes = [
    ...new Set(
      (Array.isArray(p.priorCodes) ? p.priorCodes : [])
        .map(code)
        .filter((c) => DATA.courses[c]),
    ),
  ];
  p.choices =
    p.choices && typeof p.choices === "object" && !Array.isArray(p.choices)
      ? { ...p.choices }
      : {};
  const selection = normalizeDegreeSelection(p);
  selection.minor = selectedMinor(selection)?.id || "";
  return selection;
}
export function coursesFor(raw = DEFAULT_PROFILE) {
  const p = normalizeProfile(raw),
    program = programFor(p),
    track = program.tracks.find((t) => t.id === p.track);
  const requirements = withMinor(
    withSecondFocus(
      track
        ? [
            ...program.requirements.filter(
              (r) => r.groupId !== track.replacesGroup,
            ),
            ...track.requirements,
          ]
        : program.requirements,
      p,
    ),
    p,
  );

  const resolve = (
    r,
    selected = code(p.choices[r.id]) || requiredCourseChoice(r, p),
  ) => {
    const topics = (r.allowedOptions || []).filter(
        (x) => x.id && x.title && !x.courseCode,
      ),
      topic = topics.find((x) => code(x.id) === selected),
      permitted = courseOptions(r, p).some(
        (x) => x.code === selected && !x.topic,
      );
    const cid = r.choice ? (permitted ? selected : "") : r.code,
      entry = DATA.courses[cid] || {};
    let rule = {
      all: [],
      any: [],
      coreq: [],
      minCredits: 0,
      review: true,
      ...entry.rule,
    };
    const override =
      program.trackOverrides?.[r.secondTrack || p.track]?.[cid] ||
      program.overrides?.[cid];
    if (override?.source) rule = sheetRule(override);
    if (program.level === "graduate") {
      const inProgram = new Set(
        requirements.flatMap((x) => [x.code, ...(x.options || [])]),
      );
      rule = {
        ...rule,
        minCredits: 0,
        all: rule.all.filter(
          (x) => inProgram.has(x) || p.priorCodes.includes(x),
        ),
      };
      if (
        rule.any.length &&
        !rule.any.some((x) => inProgram.has(x) || p.priorCodes.includes(x))
      )
        rule.any = [];
      rule.review = true;
    }
    // Catalogue, institution patch, applicable program sheet, school rule,
    // requirement-specific conditions, then selected topic. Reviewed corrections are final.
    rule = { ...rule, ...institution.rulePatches[cid] };
    const schoolRule = businessRule(p.program, cid);
    if (schoolRule) rule = { ...rule, ...sheetRule(schoolRule) };
    if (r.rule) rule = { ...rule, ...r.rule };
    if (r.conditionalRules?.[cid])
      rule = { ...rule, ...r.conditionalRules[cid] };
    if (topic)
      rule = {
        ...rule,
        all: (topic.prerequisiteCourses || []).map(code),
        review: true,
      };
    if (
      institution.fieldwork.includes(cid) &&
      rule.any.length &&
      rule.any.every((code) => ["FRN3210", "FRN3310"].includes(code))
    ) {
      rule = { ...rule, satisfiedBy: ["confirmedFrenchInternshipPlacement"] };
      if (p.confirmedFrenchInternshipPlacement === true) rule.any = [];
    }
    const credits = r.choice && cid ? (entry.credits ?? r.credits) : r.credits;
    return correctedCourse(p, {
      ...r,
      offeredTerms: rule.offeredTerms || r.offeredTerms,
      id: r.id,
      code: cid,
      topicId: topic?.id || "",
      title: topic
        ? `${topic.title} · course code to confirm`
        : cid
          ? override?.title || (r.choice ? entry.title || cid : r.title)
          : r.title,
      credits,
      loadCredits: credits + (r.nonDegreeCredits || 0),
      unresolved: (r.choice && !cid) || entry.creditsProvisional === true,
      rule,
      prerequisiteText: schoolRule
        ? describeRule(rule)
        : topic
          ? "CSC 4308; exact CSC 41xx registration code requires confirmation."
          : override?.source
            ? describeRule(rule)
            : entry.prerequisiteText || "",
      ruleSource: schoolRule
        ? BUSINESS_SOURCE
        : override?.source || entry.source || r.source,
      description: entry.description || "",
      lab: entry.lab === true,
      kind: /[Ee]lective|[Mm]inor|[Ss]pecial|[Tt]hematic|[Cc]oncentration/.test(
        r.category,
      )
        ? "focus"
        : /[Gg]eneral/.test(r.category)
          ? "general"
          : /[Mm]ath|[Ss]cience and/.test(r.category)
            ? "foundation"
            : "core",
    });
  };
  return allocatePrerequisiteSlots(
    requirements.map((r) => resolve(r)),
    p,
    (row, selected) =>
      resolve(
        requirements.find((r) => r.id === row.id),
        selected,
      ),
  );
}
// Saved plans may have filled both elective slots before a prerequisite was
// allocated. Find a minimal unprotected replacement for a reviewable draft.
export function fitDegreePrerequisites(raw, { protectedIds = [] } = {}) {
  let profile = normalizeProfile(raw),
    courses = coursesFor(profile);
  const protectedSet = new Set(protectedIds);
  for (let pass = 0; pass < courses.length; pass++) {
    const missing = uncoveredPrerequisites(courses, profile.priorCodes);
    if (!missing.length) break;
    const needed = new Set(missing.map(([code]) => code));
    let improved = false;
    for (const slot of [...courses]
      .reverse()
      .filter((c) => isFreeSlot(c) && !protectedSet.has(c.id))) {
      // Never displace another prerequisite to make space for this one.
      if (
        slot.code &&
        courses.some(
          (c) =>
            c.id !== slot.id &&
            [...c.rule.all, ...c.rule.coreq, ...c.rule.any].includes(slot.code),
        )
      )
        continue;
      const choices = { ...profile.choices };
      delete choices[slot.id];
      const candidate = coursesFor({ ...profile, choices }),
        replacement = candidate.find((c) => c.id === slot.id);
      if (
        !replacement.code ||
        replacement.code === slot.code ||
        !needed.has(replacement.code) ||
        uncoveredPrerequisites(candidate, profile.priorCodes).length >=
          missing.length
      )
        continue;
      profile = normalizeProfile({
        ...profile,
        choices: { ...choices, [slot.id]: replacement.code },
      });
      courses = coursesFor(profile);
      improved = true;
      break;
    }
    if (!improved) break;
  }
  // Persist inferred choices in a draft so subsequent advice sees the allocation.
  for (const c of courses)
    if (
      isFreeSlot(c) &&
      c.code &&
      c.prerequisiteFor?.length &&
      !profile.choices[c.id]
    )
      profile.choices[c.id] = c.code;
  return { profile, courses: coursesFor(profile) };
}
export function limits(p, summer) {
  if (programFor(p).level === "graduate")
    return { count: summer ? 2 : 4, credits: summer ? 7 : 12 };
  const profile = normalizeProfile(p),
    count = summer ? profile.summerCourses : profile.regularCourses;
  return {
    count,
    credits: summer ? (count === 3 ? 10 : 7) : count === 6 ? 20 : 17,
  };
}
export function termLimits(p, term, scheduling = {}) {
  const summer = term.season === "Summer",
    base = limits(p, summer),
    override = scheduling.termLoads?.find((x) => x.termId === term.id);
  if (!override) return base;
  const max =
    programFor(p).level === "graduate" ? (summer ? 2 : 4) : summer ? 3 : 6;
  if (override.courseCount > max)
    throw Error(
      "The requested semester load exceeds the supported degree limit.",
    );
  return {
    count: override.courseCount,
    credits:
      programFor(p).level === "graduate"
        ? base.credits
        : summer
          ? override.courseCount === 3
            ? 10
            : 7
          : override.courseCount === 6
            ? 20
            : 17,
  };
}
export const isFieldwork = (c) => institution.fieldwork.includes(c.code);
export function eligible(c, done, credits, same = []) {
  return canPlace(c, { done, credits, same }).ok;
}
export const termOrder = (t) =>
  t.year * 3 + ({ Spring: 0, Summer: 1, Fall: 2 }[t.season] ?? 0);
export function generatePlan(raw = DEFAULT_PROFILE, scheduling = {}) {
  const p = normalizeProfile(raw),
    cs = coursesFor(p),
    remaining = new Set(cs.map((c) => c.id)),
    done = new Set(p.priorCodes),
    terms = [];
  const byId = new Map(cs.map((course) => [course.id, course]));
  const dependentCourses = new Map(
    cs.map((course) => [
      course.id,
      course.code
        ? cs.filter(
            (next) =>
              next.id !== course.id &&
              [...next.rule.all, ...next.rule.any].includes(course.code),
          )
        : [],
    ]),
  );
  const chainDepth = new Map();
  function depth(course, visiting = new Set()) {
    if (visiting.has(course.id)) return 0;
    if (chainDepth.has(course.id)) return chainDepth.get(course.id);
    visiting.add(course.id);
    const result = Math.max(
      0,
      ...dependentCourses
        .get(course.id)
        .map((next) => 1 + depth(next, visiting)),
    );
    visiting.delete(course.id);
    chainDepth.set(course.id, result);
    return result;
  }
  for (const course of cs) depth(course);
  const fixed = scheduling.fixedTerms || [],
    fixedIds = new Set(fixed.flatMap((t) => t.courses)),
    offeringReports = normalizeScheduling(scheduling);
  const pins = new Map(
    (offeringReports.moves || []).map((x) => [x.requirementId, x.termId]),
  );
  const urgent = new Set(),
    visit = (id) => {
      const c = byId.get(id);
      if (!c || urgent.has(id)) return;
      urgent.add(id);
      for (const parent of cs.filter((x) =>
        [...c.rule.all, ...c.rule.coreq, ...c.rule.any].includes(x.code),
      ))
        visit(parent.id);
    };
  for (const id of pins.keys()) visit(id);
  for (const id of fixedIds) remaining.delete(id);
  let earlier = p.priorCodes.reduce(
      (s, id) => s + (DATA.courses[id]?.credits || 0),
      0,
    ),
    lc = p.lc,
    regular = 0;
  const prior = cs.filter(
    (c) => c.code && done.has(c.code) && !fixedIds.has(c.id),
  );
  if (prior.length) {
    terms.push({
      id: "prior",
      season: "Prior",
      year: p.startYear,
      courses: prior.map((c) => c.id),
      exchange: false,
      lc: false,
    });
    prior.forEach((c) => remaining.delete(c.id));
  }
  const baseOrder = termOrder({ season: "Fall", year: p.startYear }),
    startOrder = scheduling.notBefore
      ? Math.max(p.startYear * 3, termOrder(scheduling.notBefore))
      : baseOrder;
  for (let order = baseOrder; order < startOrder && lc; order++) {
    const season = institution.calendar[order % 3],
      year = Math.floor(order / 3);
    if (season === "Summer") continue;
    terms.push({
      id: `${season}-${year}`,
      season,
      year,
      courses: [],
      exchange: false,
      lc: true,
    });
    lc--;
  }
  for (const frozen of fixed
    .filter((t) => termOrder(t) < startOrder)
    .sort((a, b) => termOrder(a) - termOrder(b))) {
    const existing = terms.find((t) => t.id === frozen.id);
    if (existing) Object.assign(existing, structuredClone(frozen));
    else terms.push(structuredClone(frozen));
    for (const id of frozen.courses) {
      const c = byId.get(id);
      if (c?.code && !done.has(c.code)) {
        done.add(c.code);
        earlier += c.credits || 0;
      }
    }
  }
  terms.sort((a, b) =>
    a.id === "prior" ? -1 : b.id === "prior" ? 1 : termOrder(a) - termOrder(b),
  );
  for (
    let step = 0;
    step < 42 &&
    (remaining.size ||
      fixed.some((t) => !terms.some((x) => x.id === t.id)) ||
      (offeringReports.currentRegistrations || []).some(
        (t) => !terms.some((x) => x.id === t.termId),
      ));
    step++
  ) {
    const order = startOrder + step,
      season = institution.calendar[order % 3],
      year = Math.floor(order / 3),
      summer = season === "Summer";
    const fieldworkPending = cs.filter(
        (c) => remaining.has(c.id) && isFieldwork(c),
      ),
      internshipYear = p.startYear + institution.internshipYearOffset;
    const reserved =
      summer && year === internshipYear && fieldworkPending.length > 0;
    const lateInternship =
      summer &&
      year > internshipYear &&
      fieldworkPending.some((c) => eligible(c, done, earlier));
    const internshipOnly = reserved || lateInternship;
    const frozen = fixed.find((t) => t.id === `${season}-${year}`);
    const registrations = (offeringReports.currentRegistrations || []).filter(
      (t) => t.termId === `${season}-${year}`,
    );
    if (
      summer &&
      !p.summers &&
      !internshipOnly &&
      !frozen &&
      !registrations.length
    )
      continue;
    const term = frozen
      ? structuredClone(frozen)
      : {
          id: `${season}-${year}`,
          season,
          year,
          courses: [],
          exchange: false,
          lc: false,
        };
    if (registrations.length)
      term.currentRegistrations = registrations.map((t) => t.courseCode);
    if (
      scheduling.notBefore &&
      termOrder(term) < termOrder(scheduling.notBefore)
    ) {
      if (lc && !summer && !term.courses.length) {
        term.lc = true;
        lc--;
        terms.push(term);
        continue;
      }
      if (term.courses.length) {
        terms.push(term);
        for (const id of term.courses) {
          const c = byId.get(id);
          if (c?.code) done.add(c.code);
          earlier += c?.credits || 0;
        }
      }
      continue;
    }
    if (internshipOnly) term.internshipOnly = true;
    if (lc) {
      if (summer) continue;
      term.lc = true;
      lc--;
      terms.push(term);
      continue;
    }
    if (!summer) regular++;
    const cap = termLimits(p, term, offeringReports);
    if (cap.count === 0) term.loadTarget = 0;
    let used =
        term.courses.reduce(
          (sum, id) => sum + (byId.get(id)?.loadCredits || 0),
          0,
        ) +
        registrations.reduce(
          (sum, r) => sum + (DATA.courses[r.courseCode]?.credits || 0),
          0,
        ),
      count =
        term.courses.filter((id) => byId.get(id)?.loadCredits > 0).length +
        registrations.filter((r) => DATA.courses[r.courseCode]?.credits > 0)
          .length;
    const finals = cs
      .filter(
        (c) =>
          remaining.has(c.id) &&
          (c.rule.finalTerm || institution.finalCourses.includes(c.code)),
      )
      .map((c) => c.id);
    const sorted = cs
      .filter((c) => remaining.has(c.id))
      .sort((a, b) => {
        const score = (c) =>
          (urgent.has(c.id) ? 1000 : 0) +
          chainDepth.get(c.id) * 12 +
          dependentCourses.get(c.id).length * 8 -
          (c.recommendedSemester || 5) * 2 +
          (c.code === "FAS0210" ? 100 : 0) +
          (/^FYE110[12]$/.test(c.code) ? 90 : 0) +
          (courseAvailability(c.code, term.id, offeringReports).status ===
          "reported-offered"
            ? 60
            : 0);
        return (
          Number(pins.get(b.id) === term.id) -
            Number(pins.get(a.id) === term.id) || score(b) - score(a)
        );
      });
    for (const c of sorted) {
      if (pins.has(c.id) && pins.get(c.id) !== term.id) continue;
      if (!courseAvailability(c.code, term.id, offeringReports).allowed)
        continue;
      if (
        (isFieldwork(c) && (!summer || year < internshipYear)) ||
        (internshipOnly && !isFieldwork(c))
      )
        continue;
      if (term.courses.includes(c.id) || (c.rule.finalTerm && summer)) continue;
      if (
        finals.includes(c.id) &&
        (remaining.size > cap.count ||
          cs
            .filter((x) => remaining.has(x.id))
            .reduce((n, x) => n + x.loadCredits, 0) > cap.credits)
      )
        continue;
      if (c.offeredTerms && !c.offeredTerms.includes(season)) continue;
      if (
        c.rule.previousId &&
        !terms.at(-1)?.courses.includes(c.rule.previousId)
      )
        continue;
      if (!followsSeason(c.rule.previousSeason, terms.at(-1), term)) continue;
      const bundle = [c];
      for (let i = 0; i < bundle.length; i++)
        for (const x of cs.filter(
          (x) =>
            remaining.has(x.id) &&
            bundle[i].rule.coreq.includes(x.code) &&
            !term.courses.includes(x.id),
        ))
          if (!bundle.some((y) => y.id === x.id)) bundle.push(x);
      const same = [
        ...term.courses.map((id) => byId.get(id).code),
        ...bundle.map((x) => x.code),
      ];
      if (
        bundle.some(
          (x) =>
            (pins.has(x.id) && pins.get(x.id) !== term.id) ||
            !eligible(x, done, earlier, same) ||
            !courseAvailability(x.code, term.id, offeringReports).allowed ||
            (x.offeredTerms && !x.offeredTerms.includes(season)) ||
            (isFieldwork(x) && (!summer || year < internshipYear)) ||
            (internshipOnly && !isFieldwork(x)) ||
            (x.rule.finalTerm && summer) ||
            (x.rule.previousId &&
              !terms.at(-1)?.courses.includes(x.rule.previousId)) ||
            !followsSeason(x.rule.previousSeason, terms.at(-1), term),
        )
      )
        continue;
      const load = bundle.reduce((n, x) => n + x.loadCredits, 0),
        n = bundle.filter((x) => x.loadCredits > 0).length;
      if (count + n > cap.count || used + load > cap.credits) continue;
      if (
        summer &&
        [...term.courses.map((id) => byId.get(id)), ...bundle].filter(
          (x) => x.lab,
        ).length > 1
      )
        continue;
      term.courses.push(...bundle.map((x) => x.id));
      used += load;
      count += n;
    }
    if (
      !term.courses.length &&
      !reserved &&
      !registrations.length &&
      term.loadTarget !== 0
    )
      continue;
    if (p.exchange && !summer && regular >= 5 && !terms.some((t) => t.exchange))
      term.exchange = true;
    terms.push(term);
    for (const id of term.courses) {
      const c = byId.get(id);
      remaining.delete(id);
      if (c.code) {
        if (!done.has(c.code)) earlier += c.credits;
        done.add(c.code);
      } else earlier += c.credits;
    }
  }
  const finalCourses = cs.filter(
    (c) =>
      !remaining.has(c.id) &&
      !fixedIds.has(c.id) &&
      !pins.has(c.id) &&
      (c.rule.finalTerm || institution.finalCourses.includes(c.code)) &&
      !prior.some((x) => x.id === c.id),
  );
  if (finalCourses.length) {
    const lastOriginal = terms
      .filter((t) =>
        t.courses.some((id) => finalCourses.some((c) => c.id === id)),
      )
      .at(-1);
    for (const t of terms)
      t.courses = t.courses.filter(
        (id) => !finalCourses.some((c) => c.id === id),
      );
    let last = terms
      .filter((t) => t.id !== "prior" && !t.lc && t.courses.length)
      .at(-1);
    const cap = limits(p, false);
    if (
      lastOriginal &&
      (!last || terms.indexOf(last) < terms.indexOf(lastOriginal))
    )
      last = lastOriginal;
    const fits = (t) => {
      const cap = t ? termLimits(p, t, offeringReports) : limits(p, false);
      if (
        !t ||
        t.season === "Summer" ||
        t.lc ||
        finalCourses.some(
          (c) =>
            !courseAvailability(c.code, t.id, offeringReports).allowed ||
            (c.offeredTerms && !c.offeredTerms.includes(t.season)),
        )
      )
        return false;
      const load = t.courses.map((id) => byId.get(id)),
        reserved = (offeringReports.currentRegistrations || [])
          .filter((r) => r.termId === t.id)
          .map((r) => DATA.courses[r.courseCode]);
      return (
        [...load, ...finalCourses, ...reserved].filter(
          (c) => (c.loadCredits ?? c.credits) > 0,
        ).length <= cap.count &&
        [...load, ...finalCourses, ...reserved].reduce(
          (n, c) => n + (c.loadCredits ?? c.credits),
          0,
        ) <= cap.credits
      );
    };
    if (!fits(last)) {
      let cursor = last || { season: "Spring", year: p.startYear };
      last = null;
      for (let attempt = 0; attempt < 42; attempt++) {
        const season = cursor.season === "Fall" ? "Spring" : "Fall",
          year = cursor.year + (cursor.season === "Fall" ? 1 : 0);
        cursor = {
          id: `${season}-${year}`,
          season,
          year,
          courses: [],
          exchange: false,
          lc: false,
        };
        const existing = terms.find((t) => t.id === cursor.id);
        if (fits(existing || cursor)) {
          last = existing || cursor;
          if (!existing) terms.push(last);
          break;
        }
      }
    }
    if (last) last.courses.push(...finalCourses.map((c) => c.id));
    else finalCourses.forEach((c) => remaining.add(c.id));
  }
  // Try to remove a small tail without changing student-pinned or historical work.
  if (
    !fixed.length &&
    !pins.size &&
    !scheduling.notBefore &&
    !offeringReports.currentRegistrations?.length
  ) {
    const tail = terms.at(-1);
    if (
      tail &&
      !tail.lc &&
      !tail.internshipOnly &&
      !tail.exchange &&
      tail.courses.length > 0 &&
      tail.courses.length <= 2
    ) {
      const original = terms.map((t) => [...t.courses]);
      const baseline = new Set(
        validatePlan(terms, cs, p, offeringReports)
          .filter((i) => i.level === "conflict")
          .map((i) => i.text),
      );
      for (const id of [...tail.courses]) {
        const course = byId.get(id);
        if (
          isFieldwork(course) ||
          course.rule.previousId ||
          course.rule.previousSeason
        )
          break;
        for (const target of terms.slice(0, -1).reverse()) {
          if (
            target.id === "prior" ||
            target.lc ||
            target.internshipOnly ||
            target.exchange ||
            (target.season === "Summer" && course.rule.finalTerm)
          )
            continue;
          const cap = termLimits(p, target, offeringReports);
          if (
            target.courses.filter((i) => byId.get(i).loadCredits > 0).length +
              Number(course.loadCredits > 0) >
            cap.count
          )
            continue;
          tail.courses.splice(tail.courses.indexOf(id), 1);
          target.courses.push(id);
          if (
            validatePlan(terms, cs, p, offeringReports).every(
              (i) => i.level !== "conflict" || baseline.has(i.text),
            )
          )
            break;
          target.courses.pop();
          tail.courses.push(id);
        }
      }
      if (tail.courses.length)
        terms.forEach((t, i) => {
          t.courses = original[i];
        });
    }
  }
  if (remaining.size)
    terms.push({
      id: "pending",
      season: "Pending",
      year: 0,
      courses: [...remaining],
      exchange: false,
      lc: false,
    });
  return terms.filter(
    (t) =>
      t.courses.length ||
      t.lc ||
      t.internshipOnly ||
      t.currentRegistrations?.length ||
      t.loadTarget === 0,
  );
}
export function validatePlan(terms, cs, raw, scheduling = {}) {
  const p = normalizeProfile(raw),
    program = programFor(p),
    map = new Map(cs.map((c) => [c.id, c])),
    seen = new Set(),
    done = new Set(p.priorCodes),
    issues = [];
  let earlier = p.priorCodes.reduce(
      (s, id) => s + (DATA.courses[id]?.credits || 0),
      0,
    ),
    taken = new Set(p.priorCodes);
  for (const text of degreeSelectionIssues(raw))
    issues.push({ text, level: "conflict", id: "degree-selection" });
  for (const text of degreeSelectionIssues(raw, {
    requireComplete: true,
  }).filter((text) => !degreeSelectionIssues(raw).includes(text)))
    issues.push({ text, level: "review", id: "degree-selection" });
  const add = (text, level = "conflict", id = "", kind) =>
      issues.push({ text, level, id, ...(kind ? { kind } : {}) }),
    final = terms
      .filter(
        (t) =>
          !["pending", "prior"].includes(t.id) &&
          t.season !== "Summer" &&
          t.courses.length,
      )
      .at(-1)?.id;
  for (const [index, t] of terms.entries()) {
    const list = t.courses.map((id) => map.get(id)).filter(Boolean),
      cap = termLimits(p, t, scheduling),
      term = label(t),
      registrations = (scheduling.currentRegistrations || [])
        .filter((r) => r.termId === t.id)
        .map((r) => DATA.courses[r.courseCode]);
    for (const c of list) {
      if (seen.has(c.id)) add(`${c.title} appears more than once.`);
      seen.add(c.id);
    }
    if (t.id === "prior") continue;
    if (t.id === "pending") {
      add(
        `${list.length} requirements need manual placement. Open a course to inspect its prerequisites.`,
      );
      continue;
    }
    if (
      program.level === "undergraduate" &&
      t.season === "Summer" &&
      t.year === p.startYear + institution.internshipYearOffset &&
      cs.some((c) => isFieldwork(c) && !p.priorCodes.includes(c.code)) &&
      list.some((c) => !isFieldwork(c))
    )
      add(
        `${term} is reserved for internship fieldwork. Move other courses to another term.`,
      );
    if (t.internshipOnly && !list.some(isFieldwork))
      add(
        `${term}: internship fieldwork is reserved, but prerequisites or language qualification are still missing.`,
        "review",
      );
    if (
      list.filter((c) => c.loadCredits > 0).length +
        registrations.filter((c) => c.credits > 0).length >
        cap.count ||
      list.reduce((s, c) => s + c.loadCredits, 0) +
        registrations.reduce((s, c) => s + c.credits, 0) >
        cap.credits
    )
      add(
        `${term}: load exceeds ${cap.count} courses / ${cap.credits} credits, including recorded current registrations.`,
      );
    for (const c of registrations) {
      if (list.some((x) => x.code === c.code))
        add(
          `${c.code} is both a degree-plan course and a separate current registration.`,
        );
      if (!courseAvailability(c.code, t.id, scheduling).allowed)
        add(
          `${c.code}: a recorded current registration conflicts with the offering report for ${term}.`,
        );
    }
    if (t.lc && list.length)
      add(
        `${term}: degree courses overlap the selected language-center buffer.`,
      );
    if (t.season === "Summer" && list.filter((c) => c.lab).length > 1)
      add(
        `${term}: more than one laboratory course needs a separate eligibility review.`,
      );
    for (const c of list) {
      if (!courseAvailability(c.code, t.id, scheduling).allowed)
        add(
          `${c.code || c.title} in ${term}: ${courseAvailability(c.code, t.id, scheduling).reason}`,
          "conflict",
          c.id,
        );
      if (c.code && taken.has(c.code) && !c.repeatable)
        add(
          `${c.code} is counted twice. Choose a distinct course for this requirement.`,
          "conflict",
          c.id,
        );
      for (const reason of canPlace(c, {
        done,
        credits: earlier,
        same: list.map((item) => item.code),
      }).reasons)
        add(
          `${c.code || c.title} in ${term}: ${reason}.`,
          "conflict",
          c.id,
          "prerequisite",
        );
      if (
        (c.rule.finalTerm || institution.finalCourses.includes(c.code)) &&
        t.id !== final
      )
        add(
          `${c.code} belongs in the last regular semester.`,
          "conflict",
          c.id,
        );
      if (
        c.rule.previousId &&
        !terms[index - 1]?.courses.includes(c.rule.previousId)
      )
        add(
          `${c.title} must immediately follow its first registration term.`,
          "conflict",
          c.id,
        );
      if (!followsSeason(c.rule.previousSeason, terms[index - 1], t))
        add(
          `${c.title} must immediately follow the required ${c.rule.previousSeason} term.`,
          "conflict",
          c.id,
        );
      if (c.offeredTerms && !c.offeredTerms.includes(t.season))
        add(
          `${c.title}: the source-based sequence places this requirement in ${c.offeredTerms.join(" / ")}.`,
          "conflict",
          c.id,
        );
      if (
        t.exchange &&
        ((program.level === "graduate" && /thesis/i.test(c.title)) ||
          ["GBU3302", "GBU3203", "GBU4101", "MGT4301"].includes(c.code))
      )
        add(
          `${c.code || c.title}: the supplied program requires this at AUI.`,
          "conflict",
          c.id,
        );
      if (c.code) taken.add(c.code);
    }
    for (const c of list) {
      if (c.code) {
        if (!done.has(c.code)) earlier += c.credits;
        done.add(c.code);
      } else earlier += c.credits;
    }
  }
  for (const c of cs)
    if (!seen.has(c.id))
      add(`${c.title} is missing from the plan.`, "conflict", c.id);
  const topicIds = cs.filter((c) => c.topicId).map((c) => c.topicId);
  if (new Set(topicIds).size !== topicIds.length)
    add("Cybersecurity topic choices must be distinct.");
  const minor = selectedMinor(p);
  if (minor) {
    for (const x of minor.conflicts || [])
      add(`${minor.name}: ${x.text}`, "source");
    for (const r of minor.overlapRules || [])
      if (
        r.action === "mutually-exclusive" &&
        r.courses.filter((id) => cs.some((c) => c.code === id)).length > 1
      )
        add(
          `${minor.name}: ${r.courses.join(" / ")} cannot both count. See the minor source.`,
        );
    const mcs = cs.filter((c) => c.minorId),
      mc = creditsOf(mcs);
    if (mc < minor.credits.min || mc > minor.credits.max)
      add(
        `${minor.name}: selected entries total ${mc} credits; the source states ${minor.credits.min}–${minor.credits.max}. Confirm options and source differences.`,
        "review",
      );
    for (const c of mcs.filter((c) => c.replacementFor || c.approvalRequired))
      add(c.condition, "review", c.id);
  }
  const unresolved = cs.filter((c) => c.unresolved);
  if (unresolved.length)
    add(
      `${unresolved.length} requirement choices still need a course or an approved equivalent. Their displayed credits are provisional.`,
      "review",
    );
  const partial = cs.filter((c) => !c.unresolved && c.rule.review);
  if (partial.length)
    add(
      `${partial.length} courses have placement, permission, foundation, or other conditions to review in their source text.`,
      "review",
    );
  for (const move of scheduling.moves || [])
    if (
      !terms.some(
        (t) => t.id === move.termId && t.courses.includes(move.requirementId),
      )
    )
      add(
        "Requested placement was not met: " +
          move.requirementId +
          " in " +
          move.termId +
          ".",
      );
  if (
    (p.regularCourses === 6 ||
      (p.summers && p.summerCourses === 3) ||
      scheduling.termLoads?.some(
        (x) => x.courseCount === (x.termId.startsWith("Summer") ? 3 : 6),
      )) &&
    program.level === "undergraduate" &&
    (p.gpa === "" || p.gpa < 3)
  )
    add(
      `This proposal includes a heavier course-load target. CGPA ≥3.0 and good standing, or specific applicable permission, must be confirmed for the heavier load before registration.`,
      p.gpa === "" ? "review" : "conflict",
    );
  const internshipTerm = terms.find(
    (t) =>
      t.id !== "prior" &&
      t.courses.some((id) => isFieldwork(map.get(id) || {})),
  );
  if (
    program.level === "undergraduate" &&
    internshipTerm &&
    internshipTerm.id !== "pending" &&
    (internshipTerm.season !== "Summer" ||
      internshipTerm.year !== p.startYear + institution.internshipYearOffset)
  )
    add(
      "The internship falls outside the third-year summer target because the current sequence or completed work needs review.",
      "review",
    );
  const ending = terms
    .filter((t) => !["prior", "pending"].includes(t.id) && t.courses.length)
    .at(-1);
  if (
    program.level === "undergraduate" &&
    ending &&
    (ending.year > p.startYear + 4 ||
      (ending.year === p.startYear + 4 && ending.season !== "Spring"))
  )
    add(
      "The current course choices extend beyond the four-year target. Review additional prerequisites, language placement and elective choices before shortening the plan.",
      "review",
    );
  if (p.exchange)
    add(
      "Exchange is a target only: host availability and course equivalencies still need approval.",
      "review",
    );
  if (program.level === "graduate")
    add(
      "This graduate proposal assumes admission and any assigned undergraduate foundations are completed. External foundation prerequisites are not scheduled automatically. Confirm eligibility with the coordinator.",
      "review",
    );
  for (const c of program.conflicts || [])
    add(
      `${c.field || "Source difference"}: ${c.details || c.text || c.description || JSON.stringify(c)}`,
      "source",
    );
  const total = creditsOf(cs);
  if (total < program.degreeCredits.min || total > program.degreeCredits.max)
    add(
      `Selected entries total ${total} credits; the published degree range is ${program.degreeCredits.min}–${program.degreeCredits.max}. Review source differences and choices.`,
      "source",
    );
  return issues;
}
export function moveCourse(terms, id, destination) {
  if (
    !terms.some((t) => t.id === destination) ||
    !terms.some((t) => t.courses.includes(id)) ||
    destination === "prior"
  )
    throw Error("Choose a listed semester.");
  return terms.map((t) => ({
    ...t,
    courses: [
      ...t.courses.filter((c) => c !== id),
      ...(t.id === destination ? [id] : []),
    ],
  }));
}
export function restoreState(raw) {
  if (
    raw?.version !== 2 ||
    ![DATA.version, "aui-2025-26-r6-bsems-materials"].includes(raw.dataVersion)
  )
    throw Error("The saved data version has changed.");
  const profile = normalizeProfile(raw.profile),
    cs = coursesFor(profile),
    ids = new Set(cs.map((c) => c.id));
  if (!Array.isArray(raw.terms) || raw.terms.length > 50)
    throw Error("Invalid saved plan.");
  const seen = new Set(),
    termIds = new Set();
  let order = -Infinity;
  const terms = raw.terms.map((t) => {
    if (!Array.isArray(t.courses) || termIds.has(t.id))
      throw Error("Invalid semester.");
    termIds.add(t.id);
    if (!["prior", "pending"].includes(t.id)) {
      const n =
        t.year * 3 + ({ Spring: 0, Summer: 1, Fall: 2 }[t.season] ?? NaN);
      if (!Number.isFinite(n) || n <= order || t.id !== `${t.season}-${t.year}`)
        throw Error("Invalid semester order.");
      order = n;
    }
    for (const id of t.courses) {
      if (!ids.has(id) || seen.has(id)) throw Error("Invalid course list.");
      seen.add(id);
    }
    return {
      id: t.id,
      season: t.season,
      year: t.year,
      courses: t.courses,
      exchange: t.exchange === true,
      lc: t.lc === true,
      ...(t.internshipOnly ? { internshipOnly: true } : {}),
    };
  });
  if (seen.size !== ids.size) throw Error("Incomplete saved plan.");
  return {
    version: 2,
    dataVersion: DATA.version,
    profile,
    terms,
    completed: Array.isArray(raw.completed)
      ? raw.completed.filter(
          (id) => ids.has(id) && !cs.find((c) => c.id === id).unresolved,
        )
      : [],
  };
}
