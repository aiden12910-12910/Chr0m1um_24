const ALLOWED_ORIGINS = new Set([
  "https://chr0m1um-24-panel.plat1num.dpdns.org",
  "https://chr0m1um-24-panel.pages.dev"
]);
const SITEKEY = "0x4AAAAAAGsk6LnsIt_4047w";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MAX_SIGNAL_BYTES = 96 * 1024;

function corsHeaders(origin) {
  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Access-Control-Max-Age": "86400"
  };
  if (ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
function json(data, status = 200, origin = "") {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...corsHeaders(origin) }
  });
}
function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function fromB64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
async function hmac(value, secret) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value))));
}
async function validTicket(request, env) {
  if (!env.PANEL_BRIDGE_SECRET || env.PANEL_BRIDGE_SECRET.length < 32) return null;
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const payloadPart = token.slice(0, dot), signature = token.slice(dot + 1);
  const expected = await hmac(payloadPart, env.PANEL_BRIDGE_SECRET);
  if (signature.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < signature.length; i++) diff |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff) return null;
  try {
    const payload = JSON.parse(decoder.decode(fromB64url(payloadPart)));
    if (payload.v !== 1 || typeof payload.sid !== "string" || !/^[0-9a-f-]{36}$/i.test(payload.sid) ||
        !Number.isFinite(payload.exp) || payload.exp < Date.now() || payload.exp > Date.now() + 6 * 60 * 1000) return null;
    return payload;
  } catch { return null; }
}
function vmAgentAuthorized(request, env) {
  return !!env.VM_AGENT_TOKEN && env.VM_AGENT_TOKEN.length >= 32 && request.headers.get("Authorization") === "Bearer " + env.VM_AGENT_TOKEN;
}
async function readLimitedJson(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_SIGNAL_BYTES) throw new Error("too_large");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_SIGNAL_BYTES) throw new Error("too_large");
  return JSON.parse(text);
}
function validSid(value) { return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value); }
const AGENT_QUEUE_ID = "chr0m1um-agent-queue";
async function queueAction(env, action, sid) {
  const stub = env.REMOTE_RELAY.get(env.REMOTE_RELAY.idFromName(AGENT_QUEUE_ID));
  return stub.fetch("https://queue.internal/queue/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sid })
  });
}

export default {
 async fetch(request, env) {
  const url = new URL(request.url), origin = request.headers.get("Origin") || "";
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ ok: false, error: "origin_not_allowed" }, 403, origin);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });

  if (url.pathname === "/api/health" && request.method === "GET")
    return json({ ok: true, service: "Chr0m1um_24 API", status: "online", version: "0.6.0", timestamp: new Date().toISOString() }, 200, origin);

  if (url.pathname === "/api/config" && request.method === "GET")
    return json({ ok: true, turnstile: { sitekey: SITEKEY, enabled: true }, authentication: { github_oauth: true }, remote_desktop: { enabled: !!env.PANEL_BRIDGE_SECRET && !!env.VM_AGENT_TOKEN && !!env.REMOTE_RELAY && !!env.RUNTIME_STATUS } }, 200, origin);

  if (url.pathname === "/api/status" && request.method === "GET") {
   return json({
    ok: true, api: "online", version: "0.6.0",
    authentication: "configured", turnstile: "configured",
    remote_desktop: env.PANEL_BRIDGE_SECRET && env.VM_AGENT_TOKEN && env.REMOTE_RELAY && env.RUNTIME_STATUS ? "configured" : "not_fully_configured",
    timestamp: new Date().toISOString()
   }, 200, origin);
  }

  // Read-only Cloudflare account analytics. The API token stays in Worker Secrets.
  if (url.pathname === "/api/account/usage" && request.method === "GET") {
   const ticket = await validTicket(request, env);
   if (!ticket) return json({ ok: false, error: "authentication_required" }, 401, origin);
   if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) {
    return json({ ok: false, error: "cloudflare_analytics_not_configured" }, 503, origin);
   }
   if (!/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID)) {
    return json({ ok: false, error: "invalid_cloudflare_account_id" }, 503, origin);
   }
   const now = new Date();
   const date = now.toISOString().slice(0, 10);
   const monthStart = date.slice(0, 8) + "01";
   // Match the Cloudflare Dashboard month-to-date view (UTC, month start through now).
   const windowStart = monthStart + "T00:00:00.000Z";
   const query = async (selection) => {
    const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
     method: "POST",
     headers: { "Authorization": "Bearer " + env.CLOUDFLARE_API_TOKEN, "Content-Type": "application/json" },
     body: JSON.stringify({ query: `query AccountUsage {
      viewer { accounts(filter: { accountTag: "${env.CLOUDFLARE_ACCOUNT_ID}" }) { ${selection} } }
     }` })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.errors?.length) throw new Error("analytics_query_failed");
    return payload.data?.viewer?.accounts?.[0] || {};
   };
   const results = await Promise.allSettled([
    query(`workersInvocationsAdaptive(filter: { scriptName: "chr0m1um-vm-cc-api", date_geq: "${monthStart}", date_leq: "${date}" }, limit: 10000) { sum { requests cpuTimeUs duration } }`),
    query(`kvOperationsAdaptiveGroups(filter: { namespaceId: "3db6e9011af24306a1f3a59e4263f181", date_geq: "${monthStart}", date_leq: "${date}" }, limit: 10000) { sum { requests } dimensions { actionType } }`),
    query(`durableObjectsInvocationsAdaptiveGroups(filter: { namespaceId: "d35509f664424c2ca42e4a94261e1c20", date_geq: "${monthStart}", date_leq: "${date}" }, limit: 10000) { sum { requests } }`),
    query(`durableObjectsPeriodicGroups(filter: { namespaceId: "d35509f664424c2ca42e4a94261e1c20", date_geq: "${monthStart}", date_leq: "${date}" }, limit: 10000) { sum { cpuTime duration inboundWebsocketMsgCount outboundWebsocketMsgCount } }`)
   ]);
   const value = (index, key) => results[index].status === "fulfilled" ? results[index].value[key] : null;
   const workers = value(0, "workersInvocationsAdaptive")?.reduce((a, x) => ({
    requests: a.requests + Number(x.sum?.requests || 0),
    cpuTimeUs: a.cpuTimeUs + Number(x.sum?.cpuTimeUs || 0),
    duration: a.duration + Number(x.sum?.duration || 0)
   }), { requests: 0, cpuTimeUs: 0, duration: 0 }) || null;
   const kvGroups = value(1, "kvOperationsAdaptiveGroups");
   const kv = kvGroups ? kvGroups.reduce((a, x) => {
    const action = String(x.dimensions?.actionType || "").toLowerCase();
    const key = ({get:"read", getwithmetadata:"read", read:"read", put:"write", write:"write", delete:"delete", list:"list"})[action] || action;
    a[key] = (a[key] || 0) + Number(x.sum?.requests || 0);
    return a;
   }, {}) : null;
   const doRequests = value(2, "durableObjectsInvocationsAdaptiveGroups");
   const durableObjects = doRequests ? {
    requests: doRequests.reduce((n, x) => n + Number(x.sum?.requests || 0), 0),
    periodic: (value(3, "durableObjectsPeriodicGroups") || []).reduce((a, x) => ({
     cpuTime: a.cpuTime + Number(x.sum?.cpuTime || 0),
     duration: a.duration + Number(x.sum?.duration || 0),
     inboundMessages: a.inboundMessages + Number(x.sum?.inboundWebsocketMsgCount || 0),
     outboundMessages: a.outboundMessages + Number(x.sum?.outboundWebsocketMsgCount || 0)
    }), { cpuTime: 0, duration: 0, inboundMessages: 0, outboundMessages: 0 })
   } : null;
   return json({
    ok: true, source: "Cloudflare GraphQL Analytics API", date_utc: date,
    window_start_utc: windowStart, window_end_utc: now.toISOString(), period: "month_to_date_utc",
    fetched_at: now.toISOString(),
    workers: { data: workers, available: results[0].status === "fulfilled" },
    kv: { data: kv, available: results[1].status === "fulfilled" },
    durable_objects: { data: durableObjects, available: results[2].status === "fulfilled" && results[3].status === "fulfilled" },
    quota: { available: false, reason: "Analytics API reports usage, not plan quota ceilings." },
    partial: results.some(x => x.status === "rejected")
   }, 200, origin);
  }

  if (url.pathname === "/api/turnstile/verify" && request.method === "POST") {
   let body; try { body = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
   if (!body.token || typeof body.token !== "string" || body.token.length > 4096) return json({ ok: false, error: "missing_token" }, 400, origin);
   if (!env.TURNSTILE_SECRET) return json({ ok: false, error: "turnstile_not_configured" }, 503, origin);
   const form = new FormData(); form.append("secret", env.TURNSTILE_SECRET); form.append("response", body.token);
   const ip = request.headers.get("CF-Connecting-IP"); if (ip) form.append("remoteip", ip);
   const check = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
   const result = await check.json();
   return json({
     ok: !!result.success,
     challenge_ts: result.challenge_ts || null,
     hostname: result.hostname || null,
     // Cloudflare's documented error codes are safe to expose; never return the submitted token or secret.
     error_codes: result.success ? [] : (Array.isArray(result["error-codes"]) ? result["error-codes"] : ["siteverify_failed"])
    }, result.success ? 200 : 403, origin);
  }

  // Panel opens a short-lived WebSocket session. The pending marker lets the VM agent discover it.
  if (url.pathname === "/api/remote/socket" && request.method === "GET") {
   if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ ok: false, error: "websocket_required" }, 426, origin);
   const role = url.searchParams.get("role");
   const sid = url.searchParams.get("session_id");
   if (!validSid(sid) || !["panel", "runtime"].includes(role)) return json({ ok: false, error: "invalid_session" }, 400, origin);
   if (role === "panel") {
    const ticketValue = url.searchParams.get("ticket") || "";
    const ticketRequest = new Request(request.url, { headers: { "Authorization": "Bearer " + ticketValue } });
    const ticket = await validTicket(ticketRequest, env);
    if (!ticket || ticket.sid !== sid) return json({ ok: false, error: "invalid_or_expired_ticket" }, 401, origin);
    if (!env.REMOTE_RELAY) return json({ ok: false, error: "websocket_relay_not_configured" }, 503, origin);
    const queued = await queueAction(env, "enqueue", sid);
    if (!queued.ok) return json({ ok: false, error: "session_queue_unavailable" }, 503, origin);
   } else if (!vmAgentAuthorized(request, env)) {
    return json({ ok: false, error: "unauthorized" }, 401, origin);
   }
   if (!env.REMOTE_RELAY) return json({ ok: false, error: "websocket_relay_not_configured" }, 503, origin);
   const relayUrl = new URL(request.url);
   relayUrl.searchParams.delete("ticket");
   const relayRequest = new Request(relayUrl.toString(), request);
   relayRequest.headers.set("X-Relay-Role", role);
   relayRequest.headers.set("X-Relay-Session", sid);
   return env.REMOTE_RELAY.get(env.REMOTE_RELAY.idFromName(sid)).fetch(relayRequest);
  }

  // VM agent holds one authenticated WebSocket open; the queue DO pushes sessions as they arrive.
  if (url.pathname === "/api/remote/agent-queue" && request.method === "GET") {
   if (!vmAgentAuthorized(request, env)) return json({ ok: false, error: "unauthorized" }, 401, origin);
   if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ ok: false, error: "websocket_required" }, 426, origin);
   if (!env.REMOTE_RELAY) return json({ ok: false, error: "websocket_relay_not_configured" }, 503, origin);
   const queueUrl = new URL("https://queue.internal/agent");
   const queueRequest = new Request(queueUrl, request);
   queueRequest.headers.set("X-Queue-Role", "agent");
   return env.REMOTE_RELAY.get(env.REMOTE_RELAY.idFromName(AGENT_QUEUE_ID)).fetch(queueRequest);
  }

  // InstaBox VM control: short-lived server-signed panel ticket required for all operations.
  const vmMatch=url.pathname.match(/^\/vm\/operation\/([A-Za-z0-9_-]+)$/);
  const vmRoute=["/vm/status","/vm/info","/vm/start","/vm/stop"].includes(url.pathname)||!!vmMatch;
  if(vmRoute){
   const ticket=await validTicket(request,env);
   if(!ticket)return json({ok:false,error:"authentication_required"},401,origin);
   if(!env.INSTABOX_API_KEY)return json({ok:false,error:"instabox_not_configured"},503,origin);
   const machineId="m_agrjmaj5q5xop4v2nbkjm5cczy";
   const callInstaBox=async(path,method="GET")=>{
    const headers={"Authorization":"Bearer "+env.INSTABOX_API_KEY,"Accept":"application/json"};
    const options={method,headers};
    if(method==="POST"){headers["Content-Type"]="application/json";headers["Idempotency-Key"]=crypto.randomUUID();options.body="{}";}
    const response=await fetch("https://api.instabox.sh/v1"+path,options);
    const data=await response.json().catch(()=>({}));
    if(!response.ok)return {ok:false,status:response.status,code:data?.error?.code||data?.code||"instabox_request_failed"};
    return {ok:true,status:response.status,data};
   };
   if((url.pathname==="/vm/status"||url.pathname==="/vm/info")&&request.method==="GET"){
    const result=await callInstaBox("/machines/"+machineId);
    if(!result.ok)return json({ok:false,error:result.code,upstream_status:result.status},result.status>=500?502:result.status,origin);
    return json({ok:true,machine:result.data.machine||result.data.result||result.data},200,origin);
   }
   if((url.pathname==="/vm/start"||url.pathname==="/vm/stop")&&request.method==="POST"){
    let body={};try{body=await readLimitedJson(request);}catch{return json({ok:false,error:"invalid_json"},400,origin);}
    if(body&&Object.keys(body).length)return json({ok:false,error:"unexpected_fields"},400,origin);
    const action=url.pathname.endsWith("/start")?"start":"stop";
    const result=await callInstaBox("/machines/"+machineId+"/"+action,"POST");
    if(!result.ok)return json({ok:false,error:result.code,upstream_status:result.status},result.status>=500?502:result.status,origin);
    return json({ok:true,operation:result.data.operation||result.data.result||result.data},202,origin);
   }
   if(vmMatch&&request.method==="GET"){
    const result=await callInstaBox("/operations/"+encodeURIComponent(vmMatch[1]));
    if(!result.ok)return json({ok:false,error:result.code,upstream_status:result.status},result.status>=500?502:result.status,origin);
    return json({ok:true,operation:result.data.operation||result.data.result||result.data},200,origin);
   }
   return json({ok:false,error:"method_not_allowed"},405,origin);
  }

  return json({ ok: false, error: "not_found" }, 404, origin);
 }
};


// Durable Object relay for the VM desktop WebSocket transport.
// Uses the WebSocket Hibernation API so idle sockets do not pin an isolate in memory.
export class Chr0m1umRelay {
 constructor(state, env) {
  this.ctx = state;
  this.env = env;
 }
 async fetch(request) {
  const url = new URL(request.url);
  const queueActionName = url.pathname.match(/^\/queue\/(enqueue|ack|remove)$/)?.[1];
  if (queueActionName && request.method === "POST") {
   let body;
   try { body = await request.json(); } catch { return new Response("Invalid JSON", { status: 400 }); }
   const sid = body?.session_id;
   if (!validSid(sid)) return new Response("Invalid session", { status: 400 });
   const key = "pending:" + sid;
   if (queueActionName === "enqueue") {
    await this.ctx.storage.put(key, { created_at: Date.now() });
    for (const socket of this.ctx.getWebSockets("agent-queue")) await this.sendAvailable(socket);
   } else {
    await this.ctx.storage.delete(key);
   }
   return Response.json({ ok: true });
  }

  if (url.pathname === "/agent" && request.headers.get("X-Queue-Role") === "agent") {
   if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("WebSocket upgrade required", { status: 426 });
   const pair = new WebSocketPair();
   const [client, server] = Object.values(pair);
   for (const oldSocket of this.ctx.getWebSockets("agent-queue")) {
    try { oldSocket.close(4001, "Agent queue connection replaced"); } catch {}
   }
   server.serializeAttachment({ role: "agent-queue" });
   this.ctx.acceptWebSocket(server, ["agent-queue"]);
   server.send(JSON.stringify({ type: "queue_ready" }));
   await this.sendAvailable(server);
   return new Response(null, { status: 101, webSocket: client });
  }

  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
   return new Response("WebSocket upgrade required", { status: 426 });
  }
  const role = request.headers.get("X-Relay-Role");
  const sid = request.headers.get("X-Relay-Session");
  if (!validSid(sid) || !["panel", "runtime"].includes(role)) {
   return new Response("Invalid relay session", { status: 400 });
  }
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  // Keep only one active socket per role in this session Durable Object.
  for (const oldSocket of this.ctx.getWebSockets(role)) {
   try { oldSocket.close(4001, "Replaced by a newer connection"); } catch {}
  }
  server.serializeAttachment({ sessionId: sid, role });
  this.ctx.acceptWebSocket(server, [role]);
  // Do not acknowledge the queued session merely because the runtime socket
  // was accepted. The queue entry must survive until both peers are present.
  const otherRole = role === "panel" ? "runtime" : "panel";
  const peers = this.ctx.getWebSockets(otherRole).filter(socket => {
   const attachment = socket.deserializeAttachment();
   return attachment?.sessionId === sid && socket.readyState === WebSocket.OPEN;
  });
  const sendJson = (socket, data) => {
   if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
  };
  if (peers.length > 0) {
   // Acknowledge only after this session DO has confirmed the opposite peer
   // is already open. This handles either panel-first or runtime-first arrival.
   try {
    const acknowledged = await queueAction(this.env, "ack", sid);
    if (!acknowledged.ok) console.error("[Chr0m1um] Failed to acknowledge paired session", sid.slice(0, 8), acknowledged.status);
   } catch (error) {
    console.error("[Chr0m1um] Failed to acknowledge paired session", sid.slice(0, 8), error);
   }
  }
  sendJson(server, { type: "relay_connected", role, paired: peers.length > 0 });
  for (const peer of peers) {
   sendJson(server, { type: "peer_connected", role: otherRole });
   sendJson(peer, { type: "peer_connected", role });
  }
  return new Response(null, { status: 101, webSocket: client });
 }
 async sendAvailable(socket) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  const entries = await this.ctx.storage.list({ prefix: "pending:", limit: 100 });
  for (const [key, value] of entries) {
   const sid = key.slice("pending:".length);
   if (!validSid(sid)) { await this.ctx.storage.delete(key); continue; }
   if (!value || Date.now() - Number(value.created_at || 0) > 300000) {
    await this.ctx.storage.delete(key);
    continue;
   }
   try { socket.send(JSON.stringify({ type: "session_available", session_id: sid })); } catch {}
   return;
  }
 }
 async webSocketMessage(socket, message) {
  const attachment = socket.deserializeAttachment();
  if (attachment?.role === "agent-queue") {
   await this.sendAvailable(socket);
   return;
  }
  if (!attachment || !validSid(attachment.sessionId)) {
   try { socket.close(1008, "Invalid session attachment"); } catch {}
   return;
  }
  const size = typeof message === "string"
   ? new TextEncoder().encode(message).byteLength
   : (message?.byteLength || 0);
  if (size > 2 * 1024 * 1024) {
   try { socket.close(1009, "Message too large"); } catch {}
   return;
  }
  const otherRole = attachment.role === "panel" ? "runtime" : "panel";
  for (const peer of this.ctx.getWebSockets(otherRole)) {
   const peerAttachment = peer.deserializeAttachment();
   if (peerAttachment?.sessionId === attachment.sessionId && peer.readyState === WebSocket.OPEN) {
    try { peer.send(message); } catch {}
   }
  }
 }
 async webSocketClose(socket, code, reason, wasClean) {
  const attachment = socket.deserializeAttachment();
  if (attachment?.role === "agent-queue") return;
  if (!attachment?.sessionId || !["panel", "runtime"].includes(attachment.role)) {
   try { socket.close(); } catch {}
   return;
  }

  // A replaced socket may close after its replacement has already paired.
  // Ignore that stale close event instead of tearing down the new session.
  const currentRoleSockets = this.ctx.getWebSockets(attachment.role).filter(candidate => {
   const current = candidate.deserializeAttachment();
   return current?.sessionId === attachment.sessionId && candidate.readyState === WebSocket.OPEN;
  });
  if (currentRoleSockets.length > 0) {
   try { socket.close(); } catch {}
   return;
  }

  const otherRole = attachment.role === "panel" ? "runtime" : "panel";
  const peers = this.ctx.getWebSockets(otherRole).filter(peer => {
   const peerAttachment = peer.deserializeAttachment();
   return peerAttachment?.sessionId === attachment.sessionId && peer.readyState === WebSocket.OPEN;
  });

  if (attachment.role === "runtime" && peers.length > 0) {
   // Requeue an active panel session when the runtime agent drops its socket.
   try { await queueAction(this.env, "enqueue", attachment.sessionId); } catch {}
  } else if (attachment.role === "panel") {
   // A closed panel must not leave a stale session for the agent.
   try { await queueAction(this.env, "remove", attachment.sessionId); } catch {}
  }

  for (const peer of peers) {
   try { peer.send(JSON.stringify({ type: "peer_disconnected", role: attachment.role })); } catch {}
  }
  try {
   if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) socket.close(code, reason);
   else socket.close();
  } catch {}
 }
 async webSocketError(socket, error) {
  try { socket.close(1011, "WebSocket relay error"); } catch {}
 }
}