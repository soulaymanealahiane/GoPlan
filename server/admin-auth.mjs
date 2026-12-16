import { accountIdentity } from "./auth.mjs";
import { GOOGLE_TAG } from "./google-tag.mjs";
export async function ownerIdentity(request, env) {
  const user = await accountIdentity(request, env);
  const allowed = String(env.ADMIN_EMAILS || "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  return user && allowed.includes(user.email.toLowerCase()) ? user.email : null;
}
export const privateHeaders = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};
export async function adminPageGate(request, env) {
  if (await ownerIdentity(request, env)) return null;
  const signedIn = !!(await accountIdentity(request, env));
  return new Response(
    `<!doctype html><html lang="en"><head>${GOOGLE_TAG}<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GoPlan · Admin</title><link rel="icon" type="image/png" sizes="96x96" href="/favicon-round.png"><link rel="stylesheet" href="/admin/admin.css"><link rel="stylesheet" href="/notifications.css"><script type="module" src="/notifications.js"></script><link rel="stylesheet" href="/wordmark.css"><link rel="stylesheet" href="/theme.css"></head><body><main class="login panel"><a class="brand" href="/"><img class="goplan-wordmark" src="/goplan-wordmark.svg" alt="GoPlan" width="118" height="27"></a><p class="brand-slogan">A clear start to university.</p><h1>${signedIn ? "Admin access only" : "Welcome back."}</h1><p>${signedIn ? "This account does not have dashboard access." : "Sign in with your GoPlan admin email."}</p><a class="button primary" href="/signin.html?next=admin">${signedIn ? "Use another email" : "Sign in"}</a></main></body></html>`,
    {
      status: signedIn ? 403 : 200,
      headers: {
        ...privateHeaders,
        "Content-Type": "text/html; charset=utf-8",
      },
    },
  );
}
