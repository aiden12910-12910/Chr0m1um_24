(() => {
  "use strict";
  const API = "https://chr0m1um-vm-cc-api.aidenliu2026.workers.dev";
  const $ = id => document.getElementById(id);
  const number = value => Number(value || 0).toLocaleString();
  async function refreshUsage() {
    const state = $("usage-state");
    const button = $("usage-refresh");
    if (button) button.disabled = true;
    if (state) state.textContent = "Querying Cloudflare Analytics…";
    try {
      const session = await fetch("/api/session", {credentials:"same-origin",cache:"no-store"}).then(r=>r.json());
      if (!session.authenticated) throw new Error("Sign in to view account analytics.");
      const ticketResponse = await fetch("/api/remote/ticket", {
        method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:"{}"
      });
      const ticket = await ticketResponse.json().catch(()=>({}));
      if (!ticketResponse.ok || !ticket.ok) throw new Error(ticket.error || "Authorization failed.");
      const response = await fetch(API + "/api/account/usage", {
        cache:"no-store",headers:{"Authorization":"Bearer " + ticket.ticket}
      });
      const data = await response.json().catch(()=>({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Analytics request failed.");
      const workers = data.workers?.data;
      $("usage-workers-requests").textContent = workers ? number(workers.requests) : "Unavailable";
      $("usage-workers-cpu").textContent = workers ? "CPU: " + number((workers.cpuTimeUs / 1000).toFixed(1)) + " ms · Duration: " + number(workers.duration.toFixed(2)) + " GB-s" : "Workers analytics unavailable";
      const kv = data.kv?.data;
      if (kv) {
        const total = Number(kv.read || 0) + Number(kv.write || 0) + Number(kv.delete || 0) + Number(kv.list || 0);
        $("usage-kv-ops").textContent = number(total);
        $("usage-kv-breakdown").textContent = "Reads " + number(kv.read || 0) + " · Writes " + number(kv.write || 0) + " · Deletes " + number(kv.delete || 0) + " · Lists " + number(kv.list || 0);
      } else {
        $("usage-kv-ops").textContent = "Unavailable";
        $("usage-kv-breakdown").textContent = "KV analytics unavailable";
      }
      const durable = data.durable_objects?.data;
      $("usage-do-requests").textContent = durable ? number(durable.requests) : "Unavailable";
      $("usage-do-duration").textContent = durable ? "Duration " + number(durable.periodic.duration.toFixed(2)) + " GB-s · CPU " + number((durable.periodic.cpuTime / 1000).toFixed(1)) + " ms · WS messages " + number(durable.periodic.inboundMessages + durable.periodic.outboundMessages) : "Durable Objects analytics unavailable";
      $("usage-plan").textContent = "Plan: Workers Free · account plan confirmed";
      $("usage-quota-note").textContent = "Quota ceilings: not provided by Analytics API; no guessed remaining balance.";
      $("usage-state").textContent = (data.partial ? "Some datasets unavailable · " : "All available datasets loaded · ") + "Month-to-date UTC · " + data.date_utc + " · Updated " + new Date(data.fetched_at).toLocaleTimeString();
      $("system-updated").textContent = "Updated " + new Date(data.fetched_at).toLocaleTimeString();
    } catch (error) {
      if (state) state.textContent = "Usage unavailable: " + error.message;
    } finally {
      if (button) button.disabled = false;
    }
  }
  $("usage-refresh")?.addEventListener("click", refreshUsage);
  refreshUsage();
  setInterval(refreshUsage, 300000);
})();
