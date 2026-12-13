(() => {
  "use strict";
  const API = "https://chr0m1um-24-api.aidenliu2026.workers.dev";
  const $ = id => document.getElementById(id);
  const connectButton = $("ws-test-connect");
  const disconnectButton = $("ws-test-disconnect");
  const status = $("ws-test-state");
  const log = $("ws-test-log");
  let socket = null;

  function setStatus(value) { status.textContent = value; }
  function addLog(value) {
    const line = document.createElement("div");
    line.textContent = new Date().toLocaleTimeString() + " · " + value;
    log.prepend(line);
    while (log.children.length > 8) log.lastElementChild.remove();
  }
  function setBusy(connected) {
    connectButton.disabled = connected;
    disconnectButton.disabled = !connected;
  }
  async function connect() {
    setStatus("Checking GitHub session…");
    const session = await fetch("/api/session", {
      credentials: "same-origin", cache: "no-store"
    }).then(response => response.json());
    if (!session.authenticated) throw new Error("Sign in with GitHub first.");

    const turnstileToken = typeof window.chr0m1umGetTurnstileToken === "function"
      ? window.chr0m1umGetTurnstileToken()
      : (window.chr0m1umTurnstileToken || "");
    if (!turnstileToken) throw new Error("Complete the Cloudflare verification first.");

    setStatus("Creating a protected test session…");
    const issuedResponse = await fetch("/api/remote/ticket", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ turnstile_token: turnstileToken })
    });
    const issued = await issuedResponse.json().catch(() => ({}));
    if (!issuedResponse.ok || !issued.ok) throw new Error(issued.error || "Could not create session");
    if (window.chr0m1umResetTurnstile) window.chr0m1umResetTurnstile();

    const url = new URL("/api/remote/socket", API);
    url.protocol = "wss:";
    url.searchParams.set("role", "panel");
    url.searchParams.set("session_id", issued.session_id);
    url.searchParams.set("ticket", issued.ticket);
    setStatus("Waiting for Colab WebSocket…");
    socket = new WebSocket(url.toString());
    socket.addEventListener("open", () => {
      setBusy(true);
      setStatus("Panel WebSocket connected · waiting for Colab");
      addLog("Panel WebSocket opened.");
      socket.send(JSON.stringify({ type: "panel_hello", message: "Hello from Chr0m1um panel." }));
    });
    socket.addEventListener("message", event => {
      if (typeof event.data !== "string") {
        addLog("Received binary frame (" + event.data.size + " bytes).");
        return;
      }
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.type === "relay_connected") {
        addLog("Relay accepted panel connection.");
      } else if (message.type === "peer_connected") {
        setStatus("Both WebSocket endpoints connected.");
        addLog("Colab runtime connected.");
        if (socket && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "panel_hello", message: "Hello from Chr0m1um panel." }));
        }
      } else if (message.type === "runtime_hello") {
        addLog("Colab says: " + String(message.message || "connected"));
      } else if (message.type === "runtime_ack") {
        setStatus("SUCCESS · two-way WebSocket communication works.");
        addLog("Colab received the panel message and replied.");
      } else if (message.type === "peer_disconnected") {
        setStatus("Colab runtime disconnected.");
        addLog("Runtime disconnected.");
      } else if (message.type === "pong") {
        addLog("Pong received.");
      }
    });
    socket.addEventListener("close", event => {
      setBusy(false);
      if (socket) socket = null;
      setStatus("WebSocket closed (" + event.code + ").");
      addLog("WebSocket closed.");
    });
    socket.addEventListener("error", () => {
      setStatus("WebSocket connection error · check Worker relay binding.");
      addLog("WebSocket error.");
    });
  }
  connectButton.addEventListener("click", async () => {
    connectButton.disabled = true;
    try { await connect(); }
    catch (error) {
      setBusy(false);
      setStatus("Failed: " + error.message);
      addLog("Connection failed: " + error.message);
      if (window.chr0m1umResetTurnstile) window.chr0m1umResetTurnstile();
    }
  });
  disconnectButton.addEventListener("click", () => {
    if (socket) socket.close(1000, "Panel disconnected");
    socket = null;
    setBusy(false);
    setStatus("Disconnected.");
  });
  setBusy(false);
})();
