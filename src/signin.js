const $ = (id) => document.getElementById(id);
let email = "",
  mode = "signup";

let widget;
let challengeSetup;
function prepareChallenge() {
  if (challengeSetup) return challengeSetup;
  challengeSetup = fetch("/api/auth/status", {
    signal: AbortSignal.timeout(7000),
  })
    .then(async (response) => {
      if (!response.ok)
        throw Error(
          "Sign-in verification is temporarily unavailable. Please try again.",
        );
      const config = await response.json();
      if (!config.turnstileSiteKey) return;
      const script = document.createElement("script"),
        container = document.createElement("div");
      script.src =
        "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      try {
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(
            () =>
              reject(
                Error("Cloudflare verification timed out. Please try again."),
              ),
            9000,
          );
          script.onload = () => {
            clearTimeout(timeout);
            resolve();
          };
          script.onerror = () => {
            clearTimeout(timeout);
            reject(
              Error(
                "Cloudflare verification could not load. Please try again.",
              ),
            );
          };
          document.head.append(script);
        });
        const form = $("email-form");
        form.insertBefore(container, form.querySelector("button"));
        widget = window.turnstile.render(container, {
          sitekey: config.turnstileSiteKey,
          action: "email_send",
          theme: "auto",
        });
      } catch (error) {
        container.remove();
        script.remove();
        throw error;
      }
    })
    .catch((error) => {
      challengeSetup = undefined;
      throw error;
    });
  return challengeSetup;
}
const forms = ["login", "email", "code", "password"];

function status(message = "", error = false) {
  const node = $("auth-status");
  node.textContent = message;
  node.className = error ? "auth-message error" : "auth-message";
  node.setAttribute("role", error ? "alert" : "status");
  node.setAttribute("aria-live", error ? "assertive" : "polite");
}
function show(form, title, intro) {
  for (const name of forms) $(name + "-form").hidden = name !== form;
  $("auth-title").textContent = title;
  $("auth-intro").textContent = intro;
  status();
}

async function call(path, body) {
  const r = await fetch("/api/auth/" + path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(35000),
  });
  const d = await r.json();
  if (!r.ok) throw Error(d.error || "Please try again.");
  return d;
}

async function submit(event, action) {
  event.preventDefault();
  const button = event.target.querySelector("button");
  button.disabled = true;
  status("One moment…");
  try {
    await action();
  } catch (e) {
    status(
      e.name === "TimeoutError"
        ? "This is taking longer than expected. Please try again."
        : e.message,
      true,
    );
  } finally {
    button.disabled = false;
  }
}

function done() {
  for (const id of [
    "login-password",
    "new-password",
    "confirm-password",
    "code",
  ])
    $(id).value = "";
  const next = new URLSearchParams(location.search).get("next");
  const target =
    next === "admin"
      ? "/admin"
      : next === "/portal/aui" || next?.startsWith("/portal/aui?")
        ? next
        : "/portal/aui";
  location.replace(target);
}

function begin(nextMode) {
  prepareChallenge().catch(() => {});
  mode = nextMode;
  $("email").value = email || $("login-email").value;
  $("code").value = "";
  show(
    "email",
    mode === "signup" ? "Create your GoPlan account." : "Set your password.",
    mode === "signup"
      ? "Use any email. Verify it once, then choose your GoPlan password."
      : "Verify your email to choose a password. Your plans stay with you.",
  );
  $("email").focus();
}

$("login-form").onsubmit = (e) =>
  submit(e, async () => {
    await call("login", {
      email: $("login-email").value.trim(),
      password: $("login-password").value,
    });
    done();
  });

$("create-account").onclick = () => begin("signup");
$("reset-password").onclick = () => begin("reset");

$("back-login").onclick = () => {
  show("login", "Welcome back.", "Sign in to your personal roadmap.");
  $("login-email").focus();
};

$("email-form").onsubmit = (e) =>
  submit(e, async () => {
    email = $("email").value.trim();
    await prepareChallenge();
    const challenge =
      widget == null ? "" : window.turnstile.getResponse(widget);
    if (widget != null && !challenge)
      throw Error(
        "Complete the Cloudflare verification before requesting a code.",
      );
    let result;
    try {
      result = await call("send", { email, mode, challenge });
    } finally {
      if (widget != null) window.turnstile.reset(widget);
    }
    show(
      "code",
      "Check your inbox.",
      result.delivery === "unconfirmed"
        ? "Delivery is taking longer. Enter the code if it arrives, or request a new one in a minute."
        : "Enter the verification code we sent you.",
    );
    $("code").focus();
  });

$("code-form").onsubmit = (e) =>
  submit(e, async () => {
    await call("verify", { email, code: $("code").value.trim() });
    $("code").value = "";
    show(
      "password",
      "Email verified.",
      "Choose a password for future sign-ins.",
    );
    $("new-password").focus();
  });

let mismatchShown = false;
function checkPasswords(showError = false) {
  const mismatch = $("new-password").value !== $("confirm-password").value;
  if (showError || mismatchShown) {
    mismatchShown = mismatch;
    $("password-match-error").hidden = !mismatch;
    $("confirm-password").setAttribute("aria-invalid", String(mismatch));
    if (!mismatch && $("auth-status").classList.contains("error")) status();
  }
  return !mismatch;
}
$("confirm-password").onblur = () => {
  if ($("confirm-password").value) checkPasswords(true);
};
for (const id of ["new-password", "confirm-password"])
  $(id).oninput = () => checkPasswords();
$("password-form").onsubmit = (e) => {
  if (!checkPasswords(true)) {
    e.preventDefault();
    status(
      "Passwords don’t match. Enter the same password in both fields.",
      true,
    );
    $("confirm-password").focus();
    return;
  }
  return submit(e, async () => {
    await call("password", { email, password: $("new-password").value });
    done();
  });
};

$("different-email").onclick = () => begin(mode);
$("restart-verification").onclick = () => begin(mode);

if (new URLSearchParams(location.search).get("mode") === "signup")
  begin("signup");
