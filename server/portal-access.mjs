import { accountIdentity } from "./auth.mjs";

const legacyPaths = new Set([
  "/demo",
  "/demo/",
  "/demo/aui",
  "/demo.html",
  "/planner.html",
]);
export async function portalPageGate(request, env) {
  const url = new URL(request.url);
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return new Response("Invalid address", { status: 400 });
  }
  const legacyWorkspace = pathname === "/" && url.searchParams.has("workspace");
  const alias =
    legacyPaths.has(pathname) || legacyWorkspace || pathname === "/portal/aui/";
  const directoryAlias = ["/portal/", "/portal.html"].includes(pathname);
  if (
    alias ||
    directoryAlias ||
    (pathname !== url.pathname && ["/portal", "/portal/aui"].includes(pathname))
  ) {
    const target = alias
      ? "/portal/aui"
      : directoryAlias
        ? "/portal"
        : pathname;
    return new Response(null, {
      status: legacyWorkspace ? 302 : 308,
      headers: { Location: target + url.search, "Cache-Control": "no-store" },
    });
  }
  if (pathname !== "/portal/aui") return null;
  try {
    if (await accountIdentity(request, env)) return null;
  } catch {
    return new Response(
      "Sign-in is temporarily unavailable. Please try again shortly.",
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
  const signIn = new URLSearchParams({ university: "aui" });
  if (url.search) signIn.set("next", "/portal/aui" + url.search);
  return new Response(null, {
    status: 302,
    headers: {
      Location: "/signin.html?" + signIn,
      "Cache-Control": "private, no-store",
    },
  });
}
