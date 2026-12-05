import assert from "node:assert/strict";
import fs from "node:fs";
import { DATA, normalizeProfile, coursesFor } from "../src/shared/planner.js";
import {
  newJourney,
  suggestChoices,
  makePlan,
  emptyWorkspace,
  validateSavedWorkspace,
  planIssues,
} from "../src/guidance.js";
import {
  manualCoursePlan,
  manualDegreePlan,
  refreshMinorDraft,
} from "../src/dashboard-flow.js";
import {
  manualCatalogue,
  addManualCourse,
  editManualCourse,
  removeManualCourse,
  noteManualSemester,
  retainManualEdits,
} from "../src/manual-plan.js";
import {
  manualPrerequisiteIssues,
  degreeBalance,
} from "../src/manual-checks.js";
import { createDashboardController } from "../src/dashboard-controller.js";
import { dashboardView } from "../src/dashboard-view.js";
import { createWorkbook } from "../src/export.js";
import { replanSnapshot } from "../src/replanning.js";
import { handleApi } from "../server/api.mjs";
import { localDatabase } from "../server/local-db.mjs";
import { testSession } from "../tests/session-fixture.mjs";
import { serviceEntitlement } from "../server/service-allowance.mjs";
const origin = "https://planwithgoplan.com",
  oldFetch = globalThis.fetch,
  oldFormData = globalThis.FormData,
  styles = fs.readFileSync(
    new URL("./src/template-styles.xml", new URL("../", import.meta.url)),
    "utf8",
  );
let groups = 0,
  writes = 0;
globalThis.FormData = class {
  constructor(form) {
    this.form = form;
  }
  get(key) {
    return this.form.values[key] ?? null;
  }
};
const button = (action, data = {}) => ({ dataset: { action, ...data } }),
  form = (id, values = {}, dataset = {}) => {
    const error = { textContent: "" };
    return { id, values, dataset, error, querySelector: () => error };
  };
const checkState = (state) =>
  validateSavedWorkspace(JSON.parse(JSON.stringify(state)));
function seed(program) {
  const j = newJourney();
  j.profile = normalizeProfile({
    program,
    track: DATA.programs.find((p) => p.id === program).tracks[0]?.id || "",
    summers: true,
  });
  j.programChosen = true;
  const chosen = suggestChoices(j);
  j.profile = chosen.profile;
  const plan = makePlan(j);
  plan.finalizedAt = new Date().toISOString();
  return {
    ...emptyWorkspace(),
    phase: "saved",
    plan,
    journey: newJourney(plan),
  };
}
async function harness(program) {
  const DB = localDatabase(":memory:"),
    uid = crypto.randomUUID(),
    id = crypto.randomUUID(),
    session = await testSession(DB, uid);
  let state = seed(program),
    runtime = {},
    revision = 0,
    modal = "",
    exports = 0,
    paid = 0;
  const requests = [];
  const api = async (path, method = "GET", data, headers = session) =>
    handleApi(
      new Request(origin + path, {
        method,
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          ...headers,
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      }),
      { DB },
      {
        fetcher: () => {
          paid++;
          assert.fail("Manual planning must not invoke a provider.");
        },
      },
    );
  const json = async (path, method, data) => {
    const r = await api(path, method, data);
    const result = await r.json();
    assert.ok(r.ok, path + ": " + JSON.stringify(result));
    return result;
  };
  await json("/api/account/profile", "POST", {
    firstName: "Manual",
    lastName: "Tester",
    consentCloud: true,
  });
  const entitlement = await serviceEntitlement(DB, uid);
  await DB.prepare(
    "UPDATE service_entitlements SET step=5,saved=1,initial_mask=31,global_used=5,change0=2,change1=2,change2=2,change3=2,change4=2 WHERE id=?",
  )
    .bind(entitlement.id)
    .run();
  const save = async () => {
    checkState(state);
    const value = await json("/api/account/workspaces/" + id, "PUT", {
      revision,
      state,
    });
    revision = value.revision;
    writes++;
    return true;
  };
  const hooks = {
    runtime,
    read: () => state,
    render() {},
    persist() {},
    changed() {},
    notify() {},
    account: () => ({ firstName: "Manual" }),
    head: (title, sub = "") => "<h2>" + title + "</h2><p>" + sub + "</p>",
    modal(html) {
      modal = html;
    },
    close() {
      modal = "";
    },
    saveAccount: save,
    getAdvice: async () => assert.fail("Manual edits must not request advice."),
    exportPlan: async () => {
      const p = state.phase === "draft" ? state.draftPlan : state.plan;
      const bytes = await createWorkbook(
        p.terms,
        p.courses,
        p.profile,
        p.courses
          .filter((c) => p.tracking[c.id]?.status === "completed")
          .map((c) => c.id),
        planIssues(p),
        styles,
        p,
      );
      exports++;
      return bytes;
    },
  };
  let controller = createDashboardController(hooks);
  globalThis.fetch = async (path, init = {}) => {
    requests.push(String(path));
    const method = init.method || "GET";
    return api(
      String(path),
      method,
      init.body ? JSON.parse(init.body) : undefined,
    );
  };
  await controller.loadService();
  await save();
  return {
    DB,
    uid,
    id,
    entitlement,
    hooks,
    requests,
    api,
    json,
    save,
    get state() {
      return state;
    },
    get runtime() {
      return runtime;
    },
    get controller() {
      return controller;
    },
    get modal() {
      return modal;
    },
    get exports() {
      return exports;
    },
    get paid() {
      return paid;
    },
    get revision() {
      return revision;
    },
    setState(next) {
      state = next;
    },
    async submit(f) {
      await controller.submit(f);
      assert.equal(
        f.error?.textContent || "",
        "",
        f.id + ": " + f.error?.textContent,
      );
    },
    async reload() {
      const value = await json("/api/account/workspaces/" + id, "GET");
      state = checkState(value.state);
      revision = value.revision;
      runtime = {};
      hooks.runtime = runtime;
      controller = createDashboardController(hooks);
      await controller.loadService();
    },
    close() {
      DB.close();
    },
  };
}
async function group(name, fn) {
  await fn();
  groups++;
  console.log("PASS " + name);
}
try {
  for (const degree of DATA.programs.filter((p) => p.level === "undergraduate"))
    await group(
      degree.id +
        ": language and unresolved requirements, every status, placement, save/reload at zero allowance",
      async () => {
        const h = await harness(degree.id);
        try {
          assert.equal(h.runtime.dashboardPanel, "semesters");
          const unresolved = h.state.plan.courses.filter(
            (c) => !c.code || c.unresolved,
          );
          assert.ok(unresolved.length);
          for (const c of unresolved)
            for (const status of [
              "completed",
              "retake",
              "in-progress",
              "planned",
            ]) {
              const term = h.state.plan.terms.find((t) =>
                t.courses.includes(c.id),
              );
              await h.submit(
                form(
                  "dashboard-course-form",
                  { status, term: term.id },
                  { courseId: c.id },
                ),
              );
              assert.equal(h.state.plan.tracking[c.id].status, status);
            }
          const language =
            h.state.plan.courses.find((c) =>
              /French|language requirement/i.test(c.title),
            ) || unresolved[0];
          await h.submit(
            form(
              "dashboard-course-form",
              { status: "completed" },
              { courseId: language.id },
            ),
          );
          await h.save();
          await h.reload();
          assert.equal(h.state.plan.tracking[language.id].status, "completed");
          assert.equal(h.runtime.service.globalRemaining, 0);
          assert.equal(h.paid, 0);
          assert.ok(!h.requests.includes("/api/service/action"));
          assert.equal(
            refreshMinorDraft(h.state),
            h.state,
            "Restoring a personal plan must not regenerate its rows.",
          );
        } finally {
          h.close();
        }
      },
    );
  await group(
    "Catalogue contains unselected degree options and all AUI fields, with code/name search",
    async () => {
      const state = seed("BSCSC"),
        degree = manualCatalogue(state.plan.profile),
        all = manualCatalogue(state.plan.profile, { scope: "all" });
      assert.ok(all.length > degree.length);
      for (const code of ["FIN3301", "FRN3210", "CSC1401"])
        assert.ok(all.some((c) => c.code === code));
      assert.ok(
        degree.some((c) => !state.plan.courses.some((r) => r.code === c.code)),
        "Degree options must extend beyond the AI-selected rows.",
      );
      assert.ok(
        manualCatalogue(state.plan.profile, {
          scope: "all",
          search: "FIN 3301",
        }).some((c) => c.code === "FIN3301"),
      );
      assert.equal(
        manualCatalogue(state.plan.profile, {
          scope: "all",
          search: "no-such-course-7z",
        }).length,
        0,
      );
    },
  );
  await group(
    "Every catalogue entry is either placed safely or rejected without changing the plan",
    async () => {
      const state = seed("BSCSC"),
        term = state.plan.terms.find(
          (t) => t.id !== "pending" && t.id !== "prior",
        ).id;
      let accepted = 0,
        rejected = 0;
      for (const entry of manualCatalogue(state.plan.profile, {
        scope: "all",
      })) {
        const before = JSON.stringify(state.plan);
        try {
          const candidate = addManualCourse(state.plan, {
            courseCode: entry.code,
            termId: term,
            anotherAttempt: true,
          });
          checkState({
            ...state,
            plan: candidate,
            journey: newJourney(candidate),
          });
          const added = candidate.courses.find(
            (c) => !state.plan.courses.some((old) => old.id === c.id),
          );
          assert.ok(
            !manualPrerequisiteIssues(candidate).some((i) => i.id === added.id),
          );
          accepted++;
        } catch (e) {
          assert.match(e.message, /earlier|prerequisites|semester|credits/);
          assert.equal(JSON.stringify(state.plan), before);
          rejected++;
        }
      }
      assert.ok(accepted > 0 && rejected > 0);
      console.log(
        "Checked " +
          (accepted + rejected) +
          " selections: " +
          accepted +
          " safe placements, " +
          rejected +
          " protected.",
      );
    },
  );
  await group(
    "Add an outside-degree course, move it, repeat deliberate attempts and avoid accidental duplicate additions",
    async () => {
      const h = await harness("BSCSC");
      try {
        await h.submit(
          form("dashboard-add-term-form", { season: "Fall", year: "2038" }),
        );
        const term = "Fall-2038";
        h.runtime.selectedTerm = term;
        assert.ok(
          dashboardView(h.state, h.runtime).includes("This semester is empty."),
        );
        await h.controller.click(button("dashboard-add-course", { term }));
        assert.ok(h.modal.includes("All AUI courses"));
        assert.ok(h.modal.includes("Search courses"));
        await h.submit(
          form("dashboard-add-course-form", { course: "PSY1301" }, { term }),
        );
        const added = h.state.plan.courses.find(
          (c) => c.manualAddition && c.code === "PSY1301",
        );
        assert.ok(added);
        assert.ok(
          h.state.plan.terms
            .find((t) => t.id === term)
            .courses.includes(added.id),
        );
        const length = h.state.plan.courses.length;
        const next = h.state.plan.terms.find(
          (t) => t.id !== "prior" && t.id !== "pending" && t.id !== term,
        ).id;
        await h.submit(
          form(
            "dashboard-add-course-form",
            { course: "PSY1301" },
            { term: next },
          ),
        );
        assert.equal(h.state.plan.courses.length, length);
        assert.ok(
          h.state.plan.terms
            .find((t) => t.id === next)
            .courses.includes(added.id),
        );
        await h.submit(
          form(
            "dashboard-add-course-form",
            { course: "PSY1301", anotherAttempt: "on" },
            { term },
          ),
        );
        assert.equal(
          h.state.plan.courses.filter((c) => c.code === "PSY1301").length,
          2,
        );
        await h.save();
        await h.reload();
        assert.equal(
          h.state.plan.courses.filter((c) => c.code === "PSY1301").length,
          2,
        );
        assert.equal(h.runtime.service.globalRemaining, 0);
        assert.equal(h.paid, 0);
      } finally {
        h.close();
      }
    },
  );
  await group(
    "Replacement protects downstream prerequisites and permits valid personal substitutions",
    async () => {
      const original = seed("BSCSC").plan,
        c = original.courses.find((c) => c.code === "CSC1401"),
        before = JSON.stringify(original);
      assert.throws(
        () => editManualCourse(original, { id: c.id, courseCode: "PSY1301" }),
        /without its prerequisites/,
      );
      assert.equal(JSON.stringify(original), before);
      const leaf = original.courses.find((c) => c.code === "EGR4402"),
        term = original.terms.find((t) => t.courses.includes(leaf.id));
      const replaced = editManualCourse(original, {
        id: leaf.id,
        courseCode: "PSY1301",
        termId: term.id,
        status: "completed",
      });
      assert.equal(
        replaced.courses.find((x) => x.id === leaf.id).code,
        "PSY1301",
      );
      assert.equal(replaced.tracking[leaf.id].status, "completed");
      assert.ok(
        degreeBalance(replaced).missing.some((c) => c.code === "EGR4402"),
      );
      checkState({
        ...seed("BSCSC"),
        plan: replaced,
        journey: newJourney(replaced),
      });
    },
  );
  await group(
    "Removing a required or completed row cleans persistence and undo restores the entire row",
    async () => {
      const h = await harness("BBA");
      try {
        const c = h.state.plan.courses.find((c) => c.code),
          term = h.state.plan.terms.find((t) => t.courses.includes(c.id));
        await h.submit(
          form(
            "dashboard-course-form",
            { status: "completed", term: term.id },
            { courseId: c.id },
          ),
        );
        const before = JSON.stringify(h.state.plan);
        h.runtime.dashboardPanel = "courses";
        await h.controller.click(
          button("dashboard-remove-course", { courseId: c.id }),
        );
        assert.ok(!h.state.plan.courses.some((x) => x.id === c.id));
        assert.ok(!h.state.plan.tracking[c.id]);
        assert.ok(h.runtime.manualUndo);
        assert.ok(
          dashboardView(h.state, h.runtime).includes("Undo last change"),
          "Removal must offer undo from the Courses panel too.",
        );
        await h.save();
        await h.controller.click(button("dashboard-manual-undo"));
        assert.equal(JSON.stringify(h.state.plan), before);
        await h.save();
        await h.reload();
        assert.equal(h.state.plan.tracking[c.id].status, "completed");
        assert.equal(h.paid, 0);
      } finally {
        h.close();
      }
    },
  );
  await group(
    "Semester notes preserve Unicode, escape HTML, clear cleanly and appear in Excel",
    async () => {
      const h = await harness("BAIS");
      try {
        const term = h.state.plan.terms.find(
            (t) => t.id !== "prior" && t.id !== "pending",
          ).id,
          note =
            "Échange — ملاحظات\nKeep Friday free. <script>never()</script> & books";
        await h.submit(form("dashboard-term-note-form", { note }, { term }));
        await h.save();
        await h.reload();
        h.runtime.selectedTerm = term;
        const html = dashboardView(h.state, h.runtime);
        assert.ok(html.includes("Échange"));
        assert.ok(html.includes("&lt;script&gt;"));
        assert.ok(!html.includes("<script>never()"));
        const p = h.state.plan,
          bytes = await createWorkbook(
            p.terms,
            p.courses,
            p.profile,
            [],
            [],
            styles,
            p,
          ),
          xml = new TextDecoder().decode(bytes);
        assert.ok(xml.includes("Note: Échange"));
        assert.ok(xml.includes("Semester note"));
        assert.ok(xml.includes("&lt;script&gt;never()&lt;/script&gt;"));
        await h.controller.click(button("dashboard-export"));
        assert.equal(h.exports, 1);
        await h.submit(
          form("dashboard-term-note-form", { note: "" }, { term }),
        );
        await h.save();
        await h.reload();
        assert.equal(h.state.plan.terms.find((t) => t.id === term).note, "");
        assert.equal(h.paid, 0);
      } finally {
        h.close();
      }
    },
  );
  await group(
    "Empty-plan recovery, remove-semester undo and returning to an unplaced course remain usable",
    async () => {
      const h = await harness("BSEMS");
      try {
        for (const c of [...h.state.plan.courses])
          h.setState({
            ...h.state,
            plan: removeManualCourse(h.state.plan, c.id),
          });
        h.state.journey = newJourney(h.state.plan);
        await h.save();
        await h.reload();
        assert.equal(h.state.plan.courses.length, 0);
        assert.ok(
          dashboardView(h.state, h.runtime).includes("This semester is empty."),
        );
        const term = h.state.plan.terms.find(
          (t) => !["prior", "pending"].includes(t.id),
        ).id;
        await h.submit(
          form("dashboard-add-course-form", { course: "CSC1401" }, { term }),
        );
        await h.save();
        await h.reload();
        assert.equal(h.state.plan.courses.length, 1);
        const empty = h.state.plan.terms.find(
          (t) => t.id !== term && t.id !== "pending" && !t.courses.length,
        );
        await h.controller.click(
          button("dashboard-remove-term", { term: empty.id }),
        );
        assert.ok(!h.state.plan.terms.some((t) => t.id === empty.id));
        await h.controller.click(button("dashboard-manual-undo"));
        assert.ok(h.state.plan.terms.some((t) => t.id === empty.id));
        assert.equal(h.paid, 0);
      } finally {
        h.close();
      }
    },
  );
  await group(
    "Personal courses, removals, progress, placements and notes survive a settings/degree preview",
    async () => {
      const h = await harness("BSCSC");
      try {
        const first = h.state.plan.terms.find(
            (t) => t.id !== "pending" && t.id !== "prior",
          ),
          c = h.state.plan.courses.find((c) => c.code),
          removed = h.state.plan.courses.find((x) => x.id !== c.id && x.code);
        await h.submit(
          form(
            "dashboard-course-form",
            { status: "completed", term: first.id },
            { courseId: c.id },
          ),
        );
        await h.submit(
          form(
            "dashboard-term-note-form",
            { note: "Keep this semester note." },
            { term: first.id },
          ),
        );
        await h.submit(
          form(
            "dashboard-add-course-form",
            { course: "PSY1301" },
            { term: first.id },
          ),
        );
        await h.controller.click(
          button("dashboard-remove-course", { courseId: removed.id }),
        );
        const before = h.state.plan,
          settings = manualDegreePlan(before, {
            ...before.profile,
            summers: false,
          });
        assert.ok(
          settings.courses.some(
            (c) => c.manualAddition && c.code === "PSY1301",
          ),
        );
        assert.ok(!settings.courses.some((c) => c.id === removed.id));
        assert.equal(
          settings.terms.find((t) => t.id === first.id).note,
          "Keep this semester note.",
        );
        assert.equal(settings.tracking[c.id].status, "completed");
        checkState({
          ...h.state,
          plan: settings,
          journey: newJourney(settings),
        });
        const changed = manualDegreePlan(before, {
          ...before.profile,
          program: "BBA",
          track: "FIN",
          minor: "",
          secondTrack: "",
          choices: {},
        });
        assert.ok(changed.courses.some((c) => c.code === "PSY1301"));
        assert.ok(
          changed.academicRecord.some(
            (r) => r.courseCode === c.code && r.status === "completed",
          ),
        );
        checkState({ ...h.state, plan: changed, journey: newJourney(changed) });
      } finally {
        h.close();
      }
    },
  );
  await group(
    "Malformed edits fail without mutation; manual metadata and note lengths are checked by the HTTP save",
    async () => {
      const h = await harness("BSRESE");
      try {
        const p = h.state.plan,
          before = JSON.stringify(p),
          id = p.courses[0].id,
          term = p.terms[0].id;
        for (const change of [
          { id, status: "invented" },
          { id, courseCode: "FORGED9999" },
          { id, termId: "Fall-2500" },
        ])
          assert.throws(() => editManualCourse(p, change));
        assert.throws(() => noteManualSemester(p, term, "x".repeat(2001)));
        assert.equal(JSON.stringify(p), before);
        const bad = structuredClone(h.state);
        bad.plan.terms[0].note = "x".repeat(2001);
        const denied = await h.api("/api/account/workspaces/" + h.id, "PUT", {
          revision: h.revision,
          state: bad,
        });
        assert.equal(denied.status, 400);
        const saved = await h.json("/api/account/workspaces/" + h.id, "GET");
        assert.equal(saved.state.plan.terms[0].note, undefined);
        assert.equal(
          (await h.api("/api/account/workspaces/" + h.id, "GET", undefined, {}))
            .status,
          401,
        );
      } finally {
        h.close();
      }
    },
  );
  await group(
    "Two devices cannot silently overwrite edits; a stale undo never removes a subsequent change",
    async () => {
      const h = await harness("BACS");
      try {
        const term = h.state.plan.terms.find((t) => t.id !== "pending").id,
          stale = structuredClone(h.state),
          revision = h.revision;
        await h.submit(
          form("dashboard-term-note-form", { note: "Latest note" }, { term }),
        );
        await h.save();
        const result = await h.api("/api/account/workspaces/" + h.id, "PUT", {
          revision,
          state: stale,
        });
        assert.equal(result.status, 409);
        const c = h.state.plan.courses[0];
        await h.controller.click(
          button("dashboard-remove-course", { courseId: c.id }),
        );
        h.state.plan.terms.find((t) => t.id === term).note =
          "Another device changed this";
        const before = JSON.stringify(h.state.plan);
        await h.controller.click(button("dashboard-manual-undo"));
        assert.equal(JSON.stringify(h.state.plan), before);
        assert.equal(h.paid, 0);
      } finally {
        h.close();
      }
    },
  );
  await group(
    "An entirely empty workspace can export, add a semester again and retain an explicit semester removal",
    async () => {
      const h = await harness("BSCSC");
      try {
        for (const c of [...h.state.plan.courses])
          h.setState({
            ...h.state,
            plan: removeManualCourse(h.state.plan, c.id),
          });
        h.state.journey = newJourney(h.state.plan);
        for (const term of [...h.state.plan.terms].filter(
          (t) => !["prior", "pending"].includes(t.id),
        ))
          await h.controller.click(
            button("dashboard-remove-term", { term: term.id }),
          );
        h.state.plan.terms = h.state.plan.terms.filter(
          (t) => t.id !== "pending",
        );
        await h.save();
        await h.reload();
        assert.ok(
          dashboardView(h.state, h.runtime).includes(
            "Add a semester to begin.",
          ),
        );
        const p = h.state.plan,
          bytes = await createWorkbook(
            p.terms,
            p.courses,
            p.profile,
            [],
            [],
            styles,
            p,
          ),
          xml = new TextDecoder().decode(bytes);
        assert.ok(xml.includes('dimension ref="A1:D4"'));
        assert.ok(!xml.includes("A1:C0"));
        assert.ok(!xml.includes('<mergeCells count="0">'));
        await h.submit(
          form("dashboard-add-term-form", { season: "Fall", year: "2044" }),
        );
        await h.submit(
          form(
            "dashboard-add-course-form",
            { course: "CSC1401" },
            { term: "Fall-2044" },
          ),
        );
        await h.save();
        await h.reload();
        assert.equal(h.state.plan.courses.length, 1);
        assert.ok(h.state.plan.terms.some((t) => t.id === "Fall-2044"));
      } finally {
        h.close();
      }
    },
  );
  await group(
    "Preview cancellation preserves the saved manual plan, notes and allowance",
    async () => {
      const h = await harness("BBA");
      try {
        const term = h.state.plan.terms.find((t) => t.id !== "pending").id;
        await h.submit(
          form(
            "dashboard-term-note-form",
            { note: "Keep my saved note" },
            { term },
          ),
        );
        const saved = JSON.stringify(h.state.plan);
        await h.submit(
          form("dashboard-degree-form", {
            program: "BSCSC",
            track: "CSYS",
            secondTrack: "AI",
            minor: "",
          }),
        );
        assert.equal(h.state.phase, "draft");
        assert.ok(
          dashboardView(h.state, h.runtime).includes("Keep saved plan"),
        );
        await h.controller.click(button("dashboard-discard"));
        assert.equal(h.state.phase, "saved");
        assert.equal(JSON.stringify(h.state.plan), saved);
        assert.equal(h.runtime.service.globalRemaining, 0);
        assert.ok(
          !JSON.stringify(replanSnapshot(h.state.plan)).includes(
            "Keep my saved note",
          ),
          "Semester reminders must stay out of adviser snapshots.",
        );
        await h.save();
        await h.reload();
        assert.equal(
          h.state.plan.terms.find((t) => t.id === term).note,
          "Keep my saved note",
        );
      } finally {
        h.close();
      }
    },
  );
  await group(
    "Changing the starting year, course load and Language Center remains saveable after manual work",
    async () => {
      const h = await harness("BSCSC");
      try {
        const c = h.state.plan.courses.find((c) => c.code);
        await h.submit(
          form(
            "dashboard-course-form",
            { status: "completed" },
            { courseId: c.id },
          ),
        );
        await h.submit(
          form("dashboard-pace-form", {
            regular: "6",
            summer: "0",
            year: "2030",
            lc: "1",
          }),
        );
        assert.equal(h.state.draftPlan.profile.startYear, 2030);
        assert.equal(h.state.draftPlan.profile.regularCourses, 6);
        assert.equal(h.state.draftPlan.tracking[c.id].status, "completed");
        await h.controller.click(button("dashboard-save"));
        await h.reload();
        assert.equal(h.state.plan.profile.startYear, 2030);
        assert.equal(h.state.plan.profile.lc, 1);
        assert.equal(h.runtime.service.globalRemaining, 0);
        assert.equal(h.paid, 0);
      } finally {
        h.close();
      }
    },
  );
  await group(
    "The course forms reject unsafe edits without saving or spending allowance",
    async () => {
      const h = await harness("BSCSC");
      try {
        const p = h.state.plan,
          before = JSON.stringify(p),
          first = p.terms.find(
            (t) => t.id !== "prior" && t.id !== "pending",
          ).id,
          blocked = form(
            "dashboard-add-course-form",
            { course: "CSC2302" },
            { term: first },
          );
        await h.controller.submit(blocked);
        assert.match(blocked.error.textContent, /CSC1401.*earlier/);
        assert.equal(JSON.stringify(h.state.plan), before);
        const change = form(
          "dashboard-course-form",
          {
            term: p.terms
              .filter((t) => !["prior", "pending"].includes(t.id))
              .at(-1).id,
            status: "planned",
          },
          { courseId: "csc1401" },
        );
        await h.controller.submit(change);
        assert.match(change.error.textContent, /without its prerequisites/);
        assert.equal(JSON.stringify(h.state.plan), before);
        await h.save();
        await h.reload();
        assert.equal(JSON.stringify(h.state.plan), before);
        assert.equal(h.runtime.service.globalRemaining, 0);
        assert.equal(h.paid, 0);
        assert.ok(!h.requests.includes("/api/service/action"));
      } finally {
        h.close();
      }
    },
  );
  await group(
    "The degree-check sidebar updates after removal, undo, extra additions and cloud reload",
    async () => {
      const h = await harness("BSCSC");
      try {
        const initial = degreeBalance(h.state.plan);
        assert.equal(initial.missing.length, 0);
        assert.equal(initial.extra.length, 0);
        await h.controller.click(
          button("dashboard-remove-course", { courseId: "csc1401" }),
        );
        let balance = degreeBalance(h.state.plan),
          html = dashboardView(h.state, h.runtime);
        assert.ok(balance.missing.some((c) => c.code === "CSC1401"));
        assert.ok(html.includes("4 credits short"));
        assert.ok(html.includes("1 missing course"));
        assert.ok(html.includes("prerequisites"));
        await h.controller.click(button("dashboard-manual-undo"));
        assert.equal(degreeBalance(h.state.plan).missing.length, 0);
        const term = h.state.plan.terms.find(
          (t) => t.id !== "pending" && t.id !== "prior",
        ).id;
        await h.submit(
          form("dashboard-add-course-form", { course: "FRE1301" }, { term }),
        );
        await h.save();
        await h.reload();
        balance = degreeBalance(h.state.plan);
        html = dashboardView(h.state, h.runtime);
        assert.ok(balance.extra.some((c) => c.code === "FRE1301"));
        assert.ok(html.includes("3 extra credits"));
        assert.ok(html.includes("1 extra course"));
        assert.ok(html.includes("FRE1301"));
        const added = h.state.plan.courses.find((c) => c.code === "FRE1301");
        await h.controller.click(
          button("dashboard-remove-course", { courseId: added.id }),
        );
        assert.equal(degreeBalance(h.state.plan).extra.length, 0);
        assert.equal(h.paid, 0);
      } finally {
        h.close();
      }
    },
  );
  await group(
    "First save opens the semester map without a banner or paid action",
    async () => {
      const h = await harness("BSCSC");
      try {
        await h.DB.prepare(
          "UPDATE service_entitlements SET saved=0,global_used=0 WHERE id=?",
        )
          .bind(h.entitlement.id)
          .run();
        h.state.draftPlan = structuredClone(h.state.plan);
        h.state.plan = null;
        h.state.phase = "draft";
        await h.controller.loadService();
        await h.controller.click(button("dashboard-save"));
        assert.equal(h.runtime.manualWelcome, false);
        assert.ok(
          !dashboardView(h.state, h.runtime).includes(
            "Ready for university. Yours to shape.",
          ),
        );
        assert.equal(h.runtime.dashboardPanel, "semesters");
        assert.equal(h.runtime.manualWelcome, false);
        assert.equal(h.runtime.service.globalRemaining, 5);
        assert.equal(h.paid, 0);
        assert.ok(!h.requests.includes("/api/service/action"));
      } finally {
        h.close();
      }
    },
  );
} finally {
  globalThis.fetch = oldFetch;
  globalThis.FormData = oldFormData;
}
console.log(
  "Passed " +
    groups +
    " post-AI integration groups across all 8 undergraduate degrees, " +
    writes +
    " validated HTTP saves, every manual status, catalogue add/move/remove/undo, notes, reload, conflicts and Excel. Zero paid AI calls.",
);
