"use strict";
(() => {
  const $ = (s) => document.querySelector(s);
  let mode = "login", info = { needsCode: true, firstUser: false, signupClosed: false };

  const setTheme = (t) => { document.documentElement.dataset.theme = t; try { localStorage.setItem("gj-theme", t); } catch (e) {} };
  $("#themeBtn").addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));

  function setMode(m) {
    mode = m;
    document.querySelectorAll("[data-mode]").forEach((b) => b.hasAttribute("aria-pressed") && b.setAttribute("aria-pressed", String(b.dataset.mode === m)));
    document.querySelectorAll('[data-for="signup"]').forEach((el) => { el.hidden = m !== "signup"; });
    $("#codeField").hidden = m !== "signup" || !info.needsCode;
    $("#title").textContent = m === "login" ? "Welcome back" : info.firstUser ? "Set up your journal" : "Create your account";
    $("#lead").textContent = m === "login" ? "Sign in to open your journal."
      : info.firstUser ? "You are the first user, so you become the owner. Any trades already saved in this journal will be yours."
      : "Your trades, screenshots and settings are private to your account.";
    $("#submit").textContent = m === "login" ? "Sign in" : "Create account";
    $("#password").autocomplete = m === "login" ? "current-password" : "new-password";
    $("#switchLine").innerHTML = m === "login"
      ? 'New here? <button type="button" data-mode="signup">Create an account</button>'
      : 'Already have an account? <button type="button" data-mode="login">Sign in</button>';
    $("#msg").textContent = "";
    if (m === "signup" && info.signupClosed) $("#msg").textContent = "Sign-up is closed on this journal. Ask the owner to set SIGNUP_CODE.";
  }
  document.addEventListener("click", (ev) => { const b = ev.target.closest("[data-mode]"); if (b) setMode(b.dataset.mode); });

  $("#pwShow").addEventListener("click", () => {
    const i = $("#password"); i.type = i.type === "password" ? "text" : "password";
    $("#pwShow").setAttribute("aria-label", i.type === "password" ? "Show password" : "Hide password");
  });

  const go = () => { location.replace("/" + (location.hash || "")); };

  $("#form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const msg = $("#msg"), btn = $("#submit");
    const body = { action: mode, email: $("#email").value.trim(), password: $("#password").value };
    if (mode === "signup") { body.name = $("#name").value.trim(); body.code = $("#code").value.trim(); }
    if (!body.email || !body.password) { msg.textContent = "Please fill in your email and password."; return; }
    if (mode === "signup" && !body.name) { msg.textContent = "Please type your name."; return; }
    btn.disabled = true; msg.textContent = "";
    const label = btn.textContent; btn.innerHTML = '<span class="spinner"></span>' + (mode === "login" ? "Signing in" : "Creating account");
    try {
      const res = await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Something went wrong (" + res.status + ")");
      try { localStorage.setItem("gj-last-user", JSON.stringify(data.user)); } catch (e) {}
      go();
    } catch (e) {
      msg.textContent = e.message === "Failed to fetch" ? "Could not reach the server. Check your connection." : e.message;
      btn.disabled = false; btn.textContent = label;
    }
  });

  (async () => {
    try { const r = await fetch("/api/auth", { cache: "no-store" }); if (r.ok) return go(); } catch (e) {}
    try {
      const r = await fetch("/api/auth?info=1", { cache: "no-store" });
      if (r.ok) info = await r.json();
      else { const d = await r.json().catch(() => ({})); if (d.error) $("#msg").textContent = d.error; }
    } catch (e) {}
    $("#codeHint").textContent = info.firstUser ? "For the first account, this is your SIGNUP_CODE (or your old JOURNAL_PASSWORD)." : "";
    setMode(info.firstUser ? "signup" : "login");
    (mode === "signup" ? $("#name") : $("#email")).focus();
  })();
})();
