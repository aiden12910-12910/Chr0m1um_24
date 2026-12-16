(() => {
  "use strict";
  const API = "https://chr0m1um-vm-cc-api.aidenliu2026.workers.dev";
  const $ = id => document.getElementById(id);
  const viewport = $("desktop-viewport");
  const placeholder = $("desktop-placeholder");
  const status = $("desktop-connection-state");
  const displayStatus = $("desktop-display-state");
  const connectButton = $("desktop-connect");
  const disconnectButton = $("desktop-disconnect");
  if (!viewport || !connectButton) return;

  let socket = null;
  let ticket = "";
  let objectUrl = "";
  let image = null;
  let frameSize = {width: 0, height: 0};
  let lastPointerAt = 0;

  function setStatus(value) { status.textContent = value; }
  function setDisplay(value) { displayStatus.textContent = value; }
  function send(data) {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
  }
  function showFrame(blob) {
    if (!image) {
      image = document.createElement("img");
      image.alt = "Live Chr0m1um VM desktop";
      Object.assign(image.style, {
        width: "100%", height: "100%", position: "absolute", inset: "0",
        objectFit: "contain", background: "#05080e", userSelect: "none"
      });
      viewport.appendChild(image);
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(blob);
    image.src = objectUrl;
    image.onload = () => {
      frameSize.width = image.naturalWidth;
      frameSize.height = image.naturalHeight;
      setDisplay(frameSize.width + " × " + frameSize.height);
      if (placeholder) placeholder.hidden = true;
    };
  }
  function getNormalizedPoint(event) {
    if (!image || !frameSize.width || !frameSize.height) return null;
    const rect = image.getBoundingClientRect();
    const scale = Math.min(rect.width / frameSize.width, rect.height / frameSize.height);
    const renderedWidth = frameSize.width * scale;
    const renderedHeight = frameSize.height * scale;
    const left = rect.left + (rect.width - renderedWidth) / 2;
    const top = rect.top + (rect.height - renderedHeight) / 2;
    const x = (event.clientX - left) / renderedWidth;
    const y = (event.clientY - top) / renderedHeight;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return {x, y};
  }
  async function issueTicket() {
    const turnstileToken = typeof window.chr0m1umGetTurnstileToken === "function"
      ? window.chr0m1umGetTurnstileToken() : "";
    if (!turnstileToken) throw new Error("Complete Cloudflare verification first.");
    const session = await fetch("/api/session", {credentials:"same-origin",cache:"no-store"}).then(r=>r.json());
    if (!session.authenticated) throw new Error("Sign in with the authorized GitHub account first.");
    const response = await fetch("/api/remote/ticket", {
      method:"POST", credentials:"same-origin",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({turnstile_token:turnstileToken})
    });
    const data = await response.json().catch(()=>({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "Could not authorize remote desktop.");
    if (window.chr0m1umResetTurnstile) window.chr0m1umResetTurnstile();
    return data;
  }
  async function connect() {
    connectButton.disabled = true;
    setStatus("Authorizing…");
    const issued = await issueTicket();
    ticket = issued.ticket;
    const url = new URL("/api/remote/socket", API);
    url.protocol = "wss:";
    url.searchParams.set("role", "panel");
    url.searchParams.set("session_id", issued.session_id);
    url.searchParams.set("ticket", ticket);
    socket = new WebSocket(url.toString());
    socket.binaryType = "blob";
    socket.addEventListener("open", () => {
      disconnectButton.disabled = false;
      setStatus("Connected · waiting for VM agent");
      send({type:"panel_hello"});
    });
    socket.addEventListener("message", event => {
      if (typeof event.data !== "string") {
        showFrame(event.data);
        setStatus("Live · VM desktop connected");
        return;
      }
      try {
        const data = JSON.parse(event.data);
        if (data.type === "peer_connected") {
          setStatus("VM agent connected · waiting for display");
          send({type:"panel_hello"});
        } else if (data.type === "peer_disconnected") {
          setStatus("VM agent disconnected");
        } else if (data.type === "agent_hello") {
          setDisplay((data.width || "?") + " × " + (data.height || "?"));
        } else if (data.type === "input_error") {
          setStatus("Input warning: " + String(data.error || "unknown").slice(0,100));
        }
      } catch {}
    });
    socket.addEventListener("close", () => {
      socket = null;
      ticket = "";
      connectButton.disabled = false;
      disconnectButton.disabled = true;
      setStatus("Disconnected");
      setDisplay("Waiting for VM agent");
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = "";
      if (image) image.remove();
      image = null;
      if (placeholder) placeholder.hidden = false;
    });
    socket.addEventListener("error", () => setStatus("Connection error · check Worker and VM agent"));
  }
  function disconnect() {
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000,"Panel disconnected");
    else {
      connectButton.disabled = false;
      disconnectButton.disabled = true;
      setStatus("Disconnected");
    }
  }
  connectButton.addEventListener("click", async () => {
    try { await connect(); }
    catch (error) {
      setStatus("Connection failed: " + error.message);
      connectButton.disabled = false;
      if (window.chr0m1umResetTurnstile) window.chr0m1umResetTurnstile();
    }
  });
  disconnectButton.addEventListener("click", disconnect);

  viewport.addEventListener("pointermove", event => {
    const now = performance.now();
    if (now - lastPointerAt < 40) return;
    lastPointerAt = now;
    const point = getNormalizedPoint(event);
    if (point) send({type:"pointer", ...point});
  });
  viewport.addEventListener("click", event => {
    const point = getNormalizedPoint(event);
    if (point) send({type:"pointer", ...point});
    send({type:"click",button:event.button===2?"right":event.button===1?"middle":"left"});
    viewport.focus();
  });
  viewport.addEventListener("contextmenu", event => event.preventDefault());
  viewport.addEventListener("wheel", event => {
    event.preventDefault();
    send({type:"scroll",dx:event.deltaX,dy:event.deltaY});
  }, {passive:false});
  viewport.addEventListener("keydown", event => {
    const keyMap = { " ":"space", "Escape":"escape", "Enter":"enter", "Tab":"tab",
      "Backspace":"backspace", "Delete":"delete", "ArrowUp":"up", "ArrowDown":"down",
      "ArrowLeft":"left", "ArrowRight":"right", "PageUp":"pageup", "PageDown":"pagedown",
      "Control":"ctrl", "Meta":"meta" };
    const key = keyMap[event.key] || event.key;
    if (key.length === 1 || ["space","escape","enter","tab","backspace","delete","up","down","left","right","pageup","pagedown","shift","ctrl","alt","meta"].includes(key.toLowerCase()) || /^F([1-9]|1[0-2])$/.test(key)) {
      event.preventDefault();
      send({type:"key",key});
    }
  });
  viewport.addEventListener("pointerdown", () => viewport.focus());
  connectButton.disabled = false;
  disconnectButton.disabled = true;
})();
