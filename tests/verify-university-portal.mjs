import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { portalPageGate } from "../server/portal-access.mjs";
import { localDatabase } from "../server/local-db.mjs";
import { testSession } from "./session-fixture.mjs";
import { validateTraffic } from "../server/website-analytics.mjs";

const base = "https://planwithgoplan.com";
const DB = localDatabase(":memory:");
const env = { DB };
const session = await testSession(DB, "portal-student");
const request = (path, headers = {}) => new Request(base + path, { headers });

for (const path of [
  "/demo",
  "/demo/",
  "/demo/aui",
  "/demo.html",
  "/planner.html",
  "/portal/aui/",
]) {
  for (const headers of [{}, session]) {
    const response = await portalPageGate(
      request(path + "?workspace=saved", headers),
      env,
    );
    assert.equal(response.status, 308);
    assert.equal(
      response.headers.get("Location"),
      "/portal/aui?workspace=saved",
    );
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
}
for (const path of ["/portal/", "/portal.html"]) {
  const response = await portalPageGate(request(path), env);
  assert.equal(response.status, 308);
  assert.equal(response.headers.get("Location"), "/portal");
}
assert.equal(
  (await portalPageGate(request("/?workspace=saved"), env)).headers.get(
    "Location",
  ),
  "/portal/aui?workspace=saved",
);
assert.equal(
  (await portalPageGate(request("/%70ortal/aui"), env)).headers.get("Location"),
  "/portal/aui",
);
assert.equal(
  (await portalPageGate(request("/portal/aui"), env)).headers.get("Location"),
  "/signin.html?university=aui",
);
assert.equal(await portalPageGate(request("/portal/aui", session), env), null);
assert.equal(await portalPageGate(request("/portal"), env), null);
assert.equal(await portalPageGate(request("/"), env), null);
assert.equal((await portalPageGate(request("/%zz"), env)).status, 400);
const unavailable = await portalPageGate(request("/portal/aui", session), {
  DB: {
    prepare() {
      throw Error("Storage unavailable");
    },
  },
});
assert.equal(unavailable.status, 503);

const portal = fs.readFileSync("src/portal.html", "utf8");
assert.match(portal, /href="\/portal\/aui"/);
assert.match(portal, /src="\/aui-logo.png"/);
assert.equal((portal.match(/class="university-card"/g) || []).length, 1);
const planner = fs.readFileSync("src/planner.html", "utf8");
assert.match(planner, /src="\/app.js"/);
assert.ok(
  !/(?:src|href)="(?![\/#]|https?:)[^"\s]+"/.test(planner),
  "Nested planner URLs must use absolute assets.",
);
for (const name of ["src/index.html", "src/site-home.html"]) {
  const page = fs.readFileSync(name, "utf8");
  assert.match(page, /href="\/portal"/);
  assert.ok(!page.includes('href="/demo"'));
}
// New page labels must be accepted while historical demo traffic remains valid.
for (const path of ["/portal", "/portal/aui", "/demo"]) {
  const view = validateTraffic({
    visitorId: crypto.randomUUID(),
    visitId: crypto.randomUUID(),
    viewId: crypto.randomUUID(),
    path,
    activeMs: 0,
    events: {},
    device: "desktop",
    source: "direct",
  });
  assert.equal(view.path, path);
}
const ids = [
  ...fs.readFileSync("src/signin.html", "utf8").matchAll(/id="([^"]+)"/g),
].map((match) => match[1]);
for (const [next, expected] of [
  ["", "/portal/aui"],
  ["admin", "/admin"],
  ["/portal/aui?workspace=saved", "/portal/aui?workspace=saved"],
  ["https://elsewhere.invalid", "/portal/aui"],
  ["//elsewhere.invalid", "/portal/aui"],
]) {
  const nodes = Object.fromEntries(
    ids.map((id) => [id, { value: "", setAttribute() {}, focus() {} }]),
  );
  let destination;
  vm.runInNewContext(fs.readFileSync("src/signin.js", "utf8"), {
    document: { getElementById: (id) => nodes[id] },
    location: {
      search: "?" + new URLSearchParams({ next }),
      replace: (value) => {
        destination = value;
      },
    },
    URLSearchParams,
    AbortSignal,
    fetch: async () => Response.json({}),
  });
  nodes["login-email"].value = "synthetic@aui.ma";
  nodes["login-password"].value = "synthetic-test-password";
  await nodes["login-form"].onsubmit({
    preventDefault() {},
    target: { querySelector: () => ({ disabled: false }) },
  });
  assert.equal(destination, expected);
}
const requested = new URL(
  (
    await portalPageGate(request("/portal/aui?workspace=saved"), env)
  ).headers.get("Location"),
  base,
);
assert.equal(requested.searchParams.get("next"), "/portal/aui?workspace=saved");
DB.close();
console.log(
  "University portal: legacy links, preserved workspace queries, public selection, authenticated planner, failed-auth storage, nested assets and analytics passed.",
);
