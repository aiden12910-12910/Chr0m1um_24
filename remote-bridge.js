(() => {
  "use strict";
  const API = "https://chr0m1um-vm-cc-api.aidenliu2026.workers.dev";
  const $ = (id) => document.getElementById(id);
  const video = $("remote-video");
  const screen = $("remote-screen");
  const placeholder = $("remote-placeholder");
  const connectButton = $("remote-connect");
  const disconnectButton = $("remote-disconnect");
  const address = $("remote-address");
  const controls = ["remote-back", "remote-forward", "remote-reload", "remote-address", "remote-go", "remote-fullscreen"];
  let pc = null, channel = null, ticket = null, sessionId = null, pollAbort = false, pointerThrottle = 0;
  let navigationPending = false;

  function state(text) { $("remote-connection-state").textContent = text; }
  function inputState(text) { $("remote-input-state").textContent = text; }
  function setControls(enabled) {
    for (const id of controls) $(id).disabled = !enabled;
    connectButton.disabled = enabled;
    disconnectButton.disabled = !enabled;
  }
  async function api(path, options = {}) {
    const response = await fetch(API + path, { cache: "no-store", ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw new Error(data.error || "HTTP " + response.status);
    return data;
  }
  async function waitForIce(connection, timeoutMs = 15000) {
    if (connection.iceGatheringState === "complete") return;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("ICE gathering timed out")), timeoutMs);
      connection.addEventListener("icegatheringstatechange", () => {
        if (connection.iceGatheringState === "complete") { clearTimeout(timer); resolve(); }
      });
    });
  }
  async function connect() {
    if (!location.protocol.startsWith("https")) throw new Error("Secure HTTPS is required.");
    state("Checking GitHub session…");
    const session = await fetch("/api/session", { credentials: "same-origin", cache: "no-store" }).then(r => r.json());
    if (!session.authenticated) throw new Error("Sign in with the authorized GitHub account first.");
    const turnstileToken = typeof window.chr0m1umGetTurnstileToken === "function"
      ? window.chr0m1umGetTurnstileToken()
      : (window.chr0m1umTurnstileToken || "");
    if (!turnstileToken) {
      const error = new Error("Complete the Cloudflare verification checkbox before connecting.");
      error.code = "TURNSTILE_REQUIRED";
      throw error;
    }
    const issued = await fetch("/api/remote/ticket", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ turnstile_token: turnstileToken })
    }).then(async r => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) {
        const codes = Array.isArray(d.error_codes) && d.error_codes.length ? " (" + d.error_codes.join(", ") + ")" : "";
        throw new Error((d.error || "Could not issue connection ticket") + codes);
      }
      return d;
    });
    ticket = issued.ticket; sessionId = issued.session_id;
    if (window.chr0m1umResetTurnstile) window.chr0m1umResetTurnstile();
    pollAbort = false;
    pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    pc.addTransceiver("video", { direction: "recvonly" });
    channel = pc.createDataChannel("chr0m1um-control", { ordered: true });
    channel.onopen = () => { inputState("Connected · click the browser view to send input"); };
    channel.onclose = () => inputState("Disconnected");
    channel.onmessage = event => {
      try {
        const result = JSON.parse(event.data);
        if (result.url && navigationPending) {
          navigationPending = false;
          if (document.activeElement !== address) address.value = result.url;
        }
        if (!result.ok && result.error) state("Browser: " + result.error);
      } catch {}
    };
    pc.ontrack = event => {
      video.srcObject = event.streams[0];
      placeholder.hidden = true;
      video.focus();
    };
    pc.onconnectionstatechange = () => {
      state("WebRTC " + pc.connectionState);
      if (["failed", "closed"].includes(pc.connectionState)) setControls(false);
    };
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "failed") state("ICE failed · network may require TURN");
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIce(pc);
    await api("/api/remote/offer", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + ticket },
      body: JSON.stringify({ session_id: sessionId, sdp: pc.localDescription.sdp })
    });
    state("Offer sent · waiting for Colab answer…");
    const deadline = Date.now() + 150000;
    while (!pollAbort && Date.now() < deadline) {
      const answer = await api("/api/remote/answer?session_id=" + encodeURIComponent(sessionId), {
        headers: { "Authorization": "Bearer " + ticket }
      });
      if (!answer.pending && answer.sdp) {
        await pc.setRemoteDescription({ type: "answer", sdp: answer.sdp });
        setControls(true);
        state("Connecting to Colab Chromium…");
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    throw new Error("No Colab answer received. Confirm the Colab bridge is running.");
  }
  function send(action, extra = {}) {
    if (!channel || channel.readyState !== "open") return;
    channel.send(JSON.stringify({ action, ...extra }));
  }
  function navigate() {
    const value = address.value.trim();
    if (!value) return;
    navigationPending = true;
    send("navigate", { url: value });
  }
  $("remote-connect").addEventListener("click", async () => {
    connectButton.disabled = true;
    try { await connect(); }
    catch (error) {
      if (error.code !== "TURNSTILE_REQUIRED" && window.chr0m1umResetTurnstile) window.chr0m1umResetTurnstile();
      state("Connection failed: " + error.message);
      await disconnect();
    }
    finally { connectButton.disabled = !!pc && pc.connectionState !== "closed"; }
  });
  $("remote-disconnect").addEventListener("click", disconnect);
  $("remote-back").addEventListener("click", () => send("back"));
  $("remote-forward").addEventListener("click", () => send("forward"));
  $("remote-reload").addEventListener("click", () => send("reload"));
  $("remote-go").addEventListener("click", navigate);
  address.addEventListener("keydown", event => { if (event.key === "Enter") navigate(); });
  $("remote-fullscreen").addEventListener("click", () => {
    if (screen.requestFullscreen) screen.requestFullscreen();
  });
  screen.addEventListener("pointermove", event => {
    const now = performance.now();
    if (now - pointerThrottle < 45) return;
    pointerThrottle = now;
    const rect = video.getBoundingClientRect();
    if (!video.videoWidth || !video.videoHeight) return;
    const scale = Math.min(rect.width / video.videoWidth, rect.height / video.videoHeight);
    const width = video.videoWidth * scale, height = video.videoHeight * scale;
    const left = rect.left + (rect.width - width) / 2, top = rect.top + (rect.height - height) / 2;
    const x = (event.clientX - left) / scale, y = (event.clientY - top) / scale;
    if (x >= 0 && y >= 0 && x <= 1280 && y <= 720) send("pointer", { x, y });
  });
  screen.addEventListener("click", event => {
    const rect = video.getBoundingClientRect();
    if (!video.videoWidth || !video.videoHeight) return;
    const scale = Math.min(rect.width / video.videoWidth, rect.height / video.videoHeight);
    const width = video.videoWidth * scale, height = video.videoHeight * scale;
    const left = rect.left + (rect.width - width) / 2, top = rect.top + (rect.height - height) / 2;
    const x = (event.clientX - left) / scale, y = (event.clientY - top) / scale;
    if (x >= 0 && y >= 0 && x <= 1280 && y <= 720) send("click", { x, y });
    video.focus();
  });
  screen.addEventListener("wheel", event => {
    event.preventDefault(); send("wheel", { dx: event.deltaX, dy: event.deltaY });
  }, { passive: false });
  video.addEventListener("keydown", event => {
    if (event.key.length === 1 || ["Enter","Tab","Escape","Backspace","Delete","ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End","PageUp","PageDown","Control","Shift","Alt"].includes(event.key)) {
      event.preventDefault(); send("key", { key: event.key });
    }
  });
  video.addEventListener("paste", event => {
    const text = event.clipboardData?.getData("text");
    if (text) send("text", { text });
  });
  async function disconnect() {
    pollAbort = true;
    if (channel) { try { channel.close(); } catch {} }
    if (pc) { try { pc.close(); } catch {} }
    pc = null; channel = null; ticket = null; sessionId = null; navigationPending = false;
    video.srcObject = null; placeholder.hidden = false;
    setControls(false); state("Viewer disconnected"); inputState("Unavailable");
  }
  setControls(false);
  state("Ready · start the Colab bridge, then connect");
})();
