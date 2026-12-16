(() => {
  "use strict";
  const API = "https://chr0m1um-vm-cc-api.aidenliu2026.workers.dev";
  const $ = id => document.getElementById(id);
  const state = $("vm-state"), checked = $("vm-checked"), operation = $("vm-operation"), message = $("vm-message");
  if (!state) return;
  let ticket = "", ticketExpiry = 0, busy = false;
  const setMessage = value => { message.textContent = value; };
  async function getTicket() {
    if (ticket && Date.now() < ticketExpiry - 30000) return ticket;
    const token = typeof window.chr0m1umGetTurnstileToken === "function" ? window.chr0m1umGetTurnstileToken() : "";
    if (!token) throw new Error("Complete Cloudflare verification first.");
    const response = await fetch("/api/remote/ticket", {
      method: "POST", credentials: "same-origin", headers: {"Content-Type":"application/json"},
      body: JSON.stringify({turnstile_token: token})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "Could not authorize VM control.");
    ticket = data.ticket;
    ticketExpiry = Date.parse(data.expires_at) || Date.now() + 4 * 60 * 1000;
    if (window.chr0m1umResetTurnstile) window.chr0m1umResetTurnstile();
    return ticket;
  }
  async function api(path, options = {}) {
    const bearer = await getTicket();
    const response = await fetch(API + path, {cache:"no-store", ...options,
      headers: {...(options.headers || {}), "Authorization":"Bearer " + bearer}});
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw new Error(data.error || "HTTP " + response.status);
    return data;
  }
  function render(data) {
    const machine = data.machine || data.result || data;
    state.textContent = machine.status || machine.state || "Unknown";
    checked.textContent = new Date().toLocaleTimeString();
    $("vm-start").disabled = busy || ["running","starting"].includes(String(state.textContent).toLowerCase());
    $("vm-stop").disabled = busy || ["stopped","stopping"].includes(String(state.textContent).toLowerCase());
  }
  async function refresh() {
    if (busy) return;
    try { render(await api("/vm/status")); setMessage("VM status received from InstaBox."); }
    catch (e) { setMessage("Status unavailable: " + e.message); state.textContent = "Unavailable"; }
  }
  async function lifecycle(action) {
    if (busy) return;
    const verb = action === "start" ? "start" : "stop";
    if (!window.confirm("Are you sure you want to " + verb + " solar-harbor-8613?")) return;
    busy = true; $("vm-start").disabled = $("vm-stop").disabled = $("vm-refresh").disabled = true;
    setMessage(verb === "start" ? "Sending start request…" : "Sending stop request…");
    try {
      const result = await api("/vm/" + action, {method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
      const op = result.operation || result;
      operation.textContent = op.id || op.operation_id || "Submitted";
      setMessage("Request accepted. Checking operation status…");
      const id = op.id || op.operation_id;
      if (id) {
        for (let i=0;i<24;i++) {
          await new Promise(r=>setTimeout(r,2500));
          const progress = await api("/vm/operation/" + encodeURIComponent(id));
          const item = progress.operation || progress;
          operation.textContent = item.status || item.state || id;
          if (["succeeded","failed","cancelled"].includes(String(item.status || item.state).toLowerCase())) break;
        }
      }
      await refresh();
    } catch (e) { setMessage("VM action failed: " + e.message); }
    finally { busy = false; $("vm-refresh").disabled = false; await refresh(); }
  }
  $("vm-refresh").addEventListener("click", refresh);
  $("vm-start").addEventListener("click", () => lifecycle("start"));
  $("vm-stop").addEventListener("click", () => lifecycle("stop"));
  window.addEventListener("chr0m1um-turnstile-ready", refresh);
  $("turnstile-box")?.addEventListener("change", () => {});
  $("vm-start").disabled = $("vm-stop").disabled = true;
  $("vm-refresh").addEventListener("click", () => {});
  // Status is queried after the first successful verification; no polling loop creates repeated API traffic.
  const verifyState = $("turnstile-state");
  if (verifyState) {
    const observer = new MutationObserver(() => {
      if (verifyState.textContent.includes("Challenge completed")) refresh();
    });
    observer.observe(verifyState,{childList:true,subtree:true,characterData:true});
  }
})();