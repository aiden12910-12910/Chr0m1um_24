(() => {
  "use strict";
  const API = "https://chr0m1um-vm-cc-api.aidenliu2026.workers.dev";
  const $ = id => document.getElementById(id);
  const connectButton = $("ws-test-connect");
  const disconnectButton = $("ws-test-disconnect");
  const status = $("ws-test-state");
  const log = $("ws-test-log");
  const screen = $("ws-live-screen");
  const placeholder = $("ws-live-placeholder");
  let socket = null;
  let frameImage = null;
  let lastObjectUrl = null;
  let frameCount = 0;
  let firstFrameLogged = false;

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
  function showFrame(blob) {
    if (!frameImage) {
      frameImage = document.createElement("img");
      frameImage.alt = "Live remote Chromium viewport";
      Object.assign(frameImage.style, {
        position: "absolute", inset: "0", width: "100%", height: "100%",
        objectFit: "contain", background: "#05080e", zIndex: "1"
      });
      screen.appendChild(frameImage);
    }
    if (lastObjectUrl) URL.revokeObjectURL(lastObjectUrl);
    lastObjectUrl = URL.createObjectURL(blob);
    frameImage.src = lastObjectUrl;
    if (placeholder) placeholder.style.display = "none";
    frameCount++;
    if (!firstFrameLogged) {
      firstFrameLogged = true;
      addLog("First live JPEG frame displayed (" + blob.size.toLocaleString() + " bytes).");
    }
    if (frameCount % 30 === 0) {
      setStatus("Receiving live frames · " + frameCount + " frames");
    }
  }
  function clearFrame() {
    if (lastObjectUrl) URL.revokeObjectURL(lastObjectUrl);
    lastObjectUrl = null;
    if (frameImage) frameImage.remove();
    frameImage = null;
    if (placeholder) placeholder.style.display = "block";
    frameCount = 0;
    firstFrameLogged = false;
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

    setStatus("Creating a protected stream session…");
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
    setStatus("Waiting for Colab stream…");
    socket = new WebSocket(url.toString());
    socket.binaryType = "blob";
    socket.addEventListener("open", () => {
      setBusy(true);
      setStatus("Panel connected · waiting for Colab frames");
      addLog("Panel WebSocket opened.");
      socket.send(JSON.stringify({ type: "panel_hello", message: "Start browser JPEG stream." }));
    });
    socket.addEventListener("message", event => {
      if (typeof event.data !== "string") {
        showFrame(event.data);
        return;
      }
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.type === "relay_connected") {
        addLog("Relay accepted panel connection.");
      } else if (message.type === "peer_connected") {
        setStatus("Colab connected · waiting for first frame");
        addLog("Colab runtime connected.");
        if (socket && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "panel_hello", message: "Start browser JPEG stream." }));
        }
      } else if (message.type === "runtime_hello") {
        addLog("Colab says: " + String(message.message || "connected"));
      } else if (message.type === "peer_disconnected") {
        setStatus("Colab runtime disconnected.");
        addLog("Runtime disconnected.");
      } else if (message.type === "pong") {
        addLog("Pong received.");
      }
    });
    socket.addEventListener("close", event => {
      setBusy(false);
      socket = null;
      setStatus("Stopped · Colab listener remains ready for the next connection.");
      clearFrame();
      addLog("Panel stream stopped. You do not need to rerun the Colab listener.");
    });
    socket.addEventListener("error", () => {
      setStatus("WebSocket connection error · check Worker relay.");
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
    const active = socket;
    socket = null;
    setBusy(false);
    clearFrame();
    setStatus("Stopping stream…");
    if (active && active.readyState < WebSocket.CLOSING) {
      active.close(1000, "User stopped stream");
    } else {
      setStatus("Stopped · Colab listener remains ready.");
    }
  });
  setBusy(false);
})();
