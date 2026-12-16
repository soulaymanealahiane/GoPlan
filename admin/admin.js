import { refreshPilots } from "./pilots.js";
import { refreshTraction } from "./traction.js";
const $ = (id) => document.getElementById(id),
  fmt = (n) => Number(n || 0).toLocaleString(),
  names = {
    setup: "Starting point",
    direction: "Direction",
    courses: "Courses",
    targets: "Companies & exchanges",
    pace: "Degree roadmap",
    replan: "Course changes",
    change: "Plan updates",
    question: "Adviser questions",
    plan_saved: "Plans saved",
    plan_updated: "Plan updates accepted",
    targets_updated: "Destinations updated",
    excel_requested: "Excel downloads requested",
  };
let problemCursor = null,
  problemLoad = 0;
let snapshot,
  refreshVersion = 0,
  currentTab = "overview",
  students = [],
  studentsTotal = 0,
  studentsLoaded = false,
  studentLoad = 0,
  testResetStudent = null,
  testResetRequest = "";
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const local =
  location.hostname === "127.0.0.1" || location.hostname === "localhost";
if (local) $("signout").hidden = true;
async function api(path, body) {
  const r = await fetch("/api/admin/" + path, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
    signal: AbortSignal.timeout(25000),
  });
  let d;
  try {
    d = await r.json();
  } catch {
    throw Error("Unexpected server response. Refresh and try again.");
  }
  if (!r.ok) {
    if (r.status === 401 && !local) {
      $("error").replaceChildren(el("span", "Your owner session expired. "));
      const a = el("a", "Sign in again");
      a.href = "/signin.html?next=admin";
      a.target = "_top";
      $("error").append(a);
      $("error").hidden = false;
    }
    throw Error(d.error || "The request could not be completed.");
  }
  return d;
}
function card(title, value, detail, style) {
  const n = el("article", undefined, "card " + (style || ""));
  n.append(el("p", title), el("strong", value), el("small", detail));
  return n;
}
function filtered() {
  return (snapshot?.rows || []).filter(
    (r) => $("channel").value === "all" || r.channel === $("channel").value,
  );
}
function render() {
  if (!snapshot) return;
  const rows = filtered(),
    t = {
      operations: 0,
      success: 0,
      error: 0,
      cached: 0,
      duration: 0,
      calls: 0,
      input: 0,
      output: 0,
    },
    events = new Map(),
    stages = new Map(),
    days = new Map();
  for (const r of rows) {
    if (r.kind === "event") {
      events.set(r.stage, (events.get(r.stage) || 0) + r.count);
      continue;
    }
    t.operations += r.count;
    t[r.outcome] += r.count;
    t.duration += r.duration_ms;
    t.calls += r.provider_calls;
    t.input += r.input_tokens;
    t.output += r.output_tokens;
    const s = stages.get(r.stage) || {
      success: 0,
      error: 0,
      cached: 0,
      duration: 0,
    };
    s[r.outcome] += r.count;
    s.duration += r.duration_ms;
    stages.set(r.stage, s);
    const d = days.get(r.day) || { total: 0, errors: 0 };
    d.total += r.count;
    if (r.outcome === "error") d.errors += r.count;
    days.set(r.day, d);
  }
  const processed = t.success + t.error,
    rate = processed ? ((100 * t.success) / processed).toFixed(1) + "%" : "—",
    time = processed ? (t.duration / processed / 1000).toFixed(1) + "s" : "—";
  $("cards").replaceChildren(
    card(
      "Adviser requests",
      fmt(t.operations),
      "Includes reused answers",
      "primary",
    ),
    card(
      "Plans saved",
      fmt(events.get("plan_saved")),
      "Save actions, not unique students",
    ),
    card(
      "Successful responses",
      rate,
      fmt(t.error) + " failed · excludes reused answers",
    ),
    card(
      "Average response",
      time,
      "Includes retries · excludes reused answers",
    ),
  );
  $("health-cards").replaceChildren(
    card(
      "Successful operations",
      fmt(t.success),
      rate + " success rate",
      "primary",
    ),
    card(
      "Failed operations",
      fmt(t.error),
      "Adviser requests that returned an error",
    ),
    card("Cached answers", fmt(t.cached), "Reused without another model call"),
    card(
      "Provider calls",
      fmt(t.calls),
      "Includes retries and research rounds",
    ),
  );
  const max = Math.max(1, ...[...days.values()].map((d) => d.total));
  $("chart").replaceChildren();
  $("daily").replaceChildren();
  for (let i = 0; i < snapshot.days; i++) {
    const d = new Date(snapshot.since + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + i);
    const date = d.toISOString().slice(0, 10),
      value = days.get(date) || { total: 0, errors: 0 };
    const tr = el("tr");
    [date, fmt(value.total), fmt(value.errors)].forEach((x) =>
      tr.append(el("td", x)),
    );
    $("daily").append(tr);
    if (t.operations) {
      const wrap = el("div", undefined, "day"),
        bar = el("div", undefined, "bar");
      wrap.title =
        date + ": " + value.total + " operations, " + value.errors + " failed";
      bar.style.height = Math.max(2, (value.total / max) * 155) + "px";
      wrap.append(
        bar,
        el("small", i === 0 || i === snapshot.days - 1 ? date.slice(5) : ""),
      );
      $("chart").append(wrap);
    }
  }
  if (!t.operations)
    $("chart").append(el("p", "No adviser activity in this period.", "empty"));
  $("chart").setAttribute(
    "aria-label",
    fmt(t.operations) +
      " adviser operations in the selected period. A daily data table is available below.",
  );
  $("stages").replaceChildren(
    ...[...stages].map(([key, s]) => {
      const tr = el("tr");
      [
        names[key] || key,
        fmt(s.success),
        fmt(s.error),
        fmt(s.cached),
        s.success + s.error
          ? (s.duration / (s.success + s.error) / 1000).toFixed(1) + "s"
          : "—",
      ].forEach((x) => tr.append(el("td", x)));
      return tr;
    }),
  );
  if (!stages.size) {
    const tr = el("tr"),
      td = el("td", "No adviser activity recorded.");
    td.colSpan = 10;
    tr.append(td);
    $("stages").append(tr);
  }
  $("events").replaceChildren(
    ...["plan_updated", "targets_updated", "excel_requested"].map((k) =>
      eventRow(names[k], fmt(events.get(k))),
    ),
  );
  $("tokens").replaceChildren(
    eventRow("Input tokens", fmt(t.input)),
    eventRow("Output tokens", fmt(t.output)),
  );
  $("insights").replaceChildren(
    el(
      "p",
      t.error
        ? `${fmt(t.error)} ${t.error === 1 ? "request" : "requests"} failed. Check Adviser health.`
        : t.operations
          ? "No failed requests."
          : "No activity recorded.",
    ),
  );
  $("limits").replaceChildren(...snapshot.limits.map((x) => el("li", x)));
  $("status").textContent =
    (snapshot.enabled ? "Updated " : "Measurement disabled · Updated ") +
    new Date(snapshot.generatedAt).toLocaleString();
  $("export").disabled = false;
  $("export-json").disabled = false;
}
function eventRow(label, value) {
  const n = el("div", undefined, "event");
  n.append(el("span", label), el("strong", value));
  return n;
}
async function loadProblems(older = false) {
  const version = ++problemLoad;
  const status = $("problem-list-status"),
    list = $("problem-list"),
    more = $("older-problems");
  const path = older
    ? "demo-problems?before=" + problemCursor
    : "demo-problems";
  more.disabled = true;
  status.textContent = "Loading reports…";
  try {
    const { reports, nextBefore } = await api(path);
    if (version !== problemLoad) return;
    if (!older) list.replaceChildren();
    for (const report of reports) {
      const article = el("article", undefined, "demo-problem");
      article.append(
        el("h3", report.email),
        el("small", new Date(report.createdAt).toLocaleString()),
        el("p", report.message),
      );
      list.append(article);
    }
    problemCursor = nextBefore;
    more.hidden = !nextBefore;
    status.textContent = list.children.length
      ? "Newest reports first."
      : "No problems reported yet.";
  } catch (error) {
    if (version !== problemLoad) return;
    status.textContent = error.message;
  } finally {
    if (version === problemLoad) more.disabled = false;
  }
}
$("older-problems").onclick = () => loadProblems(true);
async function refresh() {
  const version = ++refreshVersion;
  $("refresh").disabled = true;
  $("error").hidden = true;
  try {
    if (currentTab === "problems") {
      await loadProblems();
      return;
    }
    if (currentTab === "traction") {
      await refreshTraction($("period").value);
      return;
    }
    if (currentTab === "pilots") {
      await refreshPilots();
      return;
    }
    if (currentTab === "students") {
      await loadStudents();
      return;
    }
    const data = await api("analytics?days=" + $("period").value);
    if (version !== refreshVersion) return;
    snapshot = data;
    render();
  } catch (e) {
    if (version !== refreshVersion) return;
    if ($("error").hidden) {
      $("error").textContent = e.message;
      $("error").hidden = false;
    }
    $("status").textContent = snapshot
      ? "Showing the last successful snapshot; these numbers are not fresh."
      : "No data loaded.";
  } finally {
    if (version === refreshVersion) $("refresh").disabled = false;
  }
}
const titles = {
  problems: "Demo reports",
  traction: "Website traction",
  pilots: "University access",
  students: "Students",
  overview: "Overview",
  reliability: "Adviser health",
  data: "Data & exports",
};
function showTab(tab) {
  if (!titles[tab]) return;
  currentTab = tab;
  document
    .querySelectorAll(".view")
    .forEach((v) => (v.hidden = v.id !== "view-" + tab));
  document
    .querySelectorAll("nav [data-tab]")
    .forEach((b) =>
      b.setAttribute("aria-current", b.dataset.tab === tab ? "page" : "false"),
    );
  $("section-label").textContent = "GOPLAN";
  $("page-title").textContent = titles[tab];
  const measured = ["overview", "traction", "reliability", "data"].includes(
    tab,
  );
  $("period-control").hidden = !measured;
  $("status").hidden = !measured || tab === "traction";
  if (tab === "traction" || tab === "problems") refresh();
  if (tab === "students" && !studentsLoaded) loadStudents();
  if (tab === "pilots") refreshPilots();
}
function download(type) {
  if (!snapshot) return;
  const a = el("a");
  a.href =
    "/api/admin/export?days=" +
    snapshot.days +
    "&channel=" +
    encodeURIComponent($("channel").value) +
    "&format=" +
    type;
  a.download = "GoPlan-usage." + type;
  document.body.append(a);
  a.click();
  a.remove();
}
$("export").onclick = () => download("csv");
$("export-json").onclick = () => download("json");
$("refresh").onclick = refresh;
$("period").onchange = refresh;
$("channel").onchange = render;
document
  .querySelectorAll("[data-tab]")
  .forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
refresh();

async function loadStudents() {
  $("student-error").hidden = true;
  $("student-count").textContent = "Loading profiles…";
  const version = ++studentLoad;
  try {
    let cursor = "";
    const loaded = new Map();
    do {
      const data = await api(
        "students" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
      );
      if (version !== studentLoad) return;
      for (const student of data.students)
        loaded.set(student.id || student.email, student);
      students = [...loaded.values()];
      studentsTotal = data.total;
      cursor = data.nextCursor || "";
      renderStudents();
    } while (cursor);
    studentsLoaded = true;
  } catch (e) {
    if (version !== studentLoad) return;
    $("student-error").textContent = e.message;
    $("student-error").hidden = false;
    $("student-count").textContent = "Profiles could not be refreshed.";
  }
}
function renderStudents() {
  const q = $("student-search").value.trim().toLowerCase(),
    rows = students.filter((s) =>
      [
        s.firstName,
        s.lastName,
        s.email,
        s.academicPath?.degree,
        s.academicPath?.major,
        s.academicPath?.minor,
        s.academicPath?.focusLabel,
        ...(s.academicPath?.focuses || []),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  $("student-count").textContent = q
    ? rows.length + " matches in " + students.length + " loaded profiles"
    : studentsTotal > students.length
      ? "Showing " +
        students.length +
        " of " +
        fmt(studentsTotal) +
        " registered profiles"
      : fmt(studentsTotal) + " registered profiles";
  $("student-rows").replaceChildren(
    ...rows.map((s) => {
      const tr = el("tr");
      const path = s.academicPath;
      [
        s.firstName + " " + s.lastName,
        s.email,
        path?.degree || "—",
        path?.major ? path.major + " (" + path.programId + ")" : "—",
        path?.minor ||
          (path?.minorApplicable
            ? "Not chosen"
            : path?.programId
              ? "Not applicable"
              : "—"),
        path?.focusLabel
          ? path.focusLabel + ": " + (path.focuses?.join(" + ") || "Not chosen")
          : path?.programId
            ? "Not applicable"
            : "—",
        path?.status || "No roadmap yet",
        new Date(s.createdAt).toLocaleDateString(),
        new Date(s.lastSeenAt).toLocaleString(),
      ].forEach((v) => tr.append(el("td", v)));
      const controls = el("td"),
        reset = el("button", "Reset test");
      reset.disabled = local;
      reset.onclick = () => {
        testResetStudent = s;
        testResetRequest = crypto.randomUUID();
        $("test-reset-email").textContent = s.email;
        $("test-reset-error").hidden = true;
        $("test-reset-dialog").showModal();
      };
      controls.append(reset);
      if (s.lastResetId) {
        const undo = el("button", "Undo reset");
        undo.disabled = local;
        undo.onclick = async () => {
          undo.disabled = true;
          try {
            await api("students/undo-reset", {
              resetId: s.lastResetId,
              confirm: s.email.toLowerCase(),
            });
            $("student-test-status").textContent =
              "Previous test restored for " + s.email + ".";
            $("student-test-status").hidden = false;
            await loadStudents();
          } catch (e) {
            $("student-error").textContent = e.message;
            $("student-error").hidden = false;
          } finally {
            undo.disabled = false;
          }
        };
        controls.append(undo);
      }
      tr.append(controls);
      return tr;
    }),
  );
  if (!rows.length) {
    const tr = el("tr"),
      td = el("td", "No profiles match.");
    td.colSpan = 10;
    tr.append(td);
    $("student-rows").append(tr);
  }
}
$("close-test-reset").onclick = () => $("test-reset-dialog").close();
$("test-reset-form").onsubmit = async (event) => {
  event.preventDefault();
  if (!testResetStudent) return;
  $("confirm-test-reset").disabled = true;
  $("test-reset-error").hidden = true;
  try {
    const result = await api("students/reset-test", {
      email: testResetStudent.email,
      confirm: testResetStudent.email.toLowerCase(),
      requestId: testResetRequest,
    });
    $("test-reset-dialog").close();
    $("student-test-status").textContent =
      "Test reset for " +
      result.email +
      ". Ask them to reload GoPlan: 1 roadmap, 10 stage changes and 5 global changes are available.";
    $("student-test-status").hidden = false;
    await loadStudents();
  } catch (e) {
    $("test-reset-error").textContent = e.message;
    $("test-reset-error").hidden = false;
  } finally {
    $("confirm-test-reset").disabled = false;
  }
};
$("student-search").oninput = renderStudents;

$("signout").onclick = async () => {
  const r = await fetch("/api/auth/signout", {
    method: "POST",
    credentials: "same-origin",
  });
  if (r.ok) location.assign("/signin.html?next=admin");
  else {
    $("error").textContent = "Could not sign out. Please retry.";
    $("error").hidden = false;
  }
};
