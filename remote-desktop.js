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
  function setRuntimeBridge(value) {
    const bridge = $("runtime-bridge-state");
    if (bridge) bridge.textContent = value;
  }
  function send(data) {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
  }
  function showFrame(blob) {
    if (!image) {
      image = document.createElement("img");
      image.alt = "Live Chr0m1um VM desktop";
      image.draggable = false;
      Object.assign(image.style, {
        width: "100%", height: "100%", position: "absolute", inset: "0",
        objectFit: "contain", background: "#05080e", userSelect: "none",
        pointerEvents: "none", WebkitUserDrag: "none"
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
    setRuntimeBridge("Connecting");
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
      setRuntimeBridge("Waiting for VM agent");
      send({type:"panel_hello"});
    });
    socket.addEventListener("message", event => {
      if (typeof event.data !== "string") {
        showFrame(event.data);
        setStatus("Live · VM desktop connected");
        setRuntimeBridge("Connected");
        return;
      }
      try {
        const data = JSON.parse(event.data);
        if (data.type === "peer_connected") {
          setStatus("VM agent connected · waiting for display");
          setRuntimeBridge("Connected · waiting for display");
          send({type:"panel_hello"});
        } else if (data.type === "peer_disconnected") {
          setStatus("VM agent disconnected");
          setRuntimeBridge("Disconnected");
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
      setRuntimeBridge("Disconnected");
      setDisplay("Waiting for VM agent");
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = "";
      if (image) image.remove();
      image = null;
      if (placeholder) placeholder.hidden = false;
    });
    socket.addEventListener("error", () => {
      setStatus("Connection error · check Worker and VM agent");
      setRuntimeBridge("Connection error");
    });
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
      setRuntimeBridge("Unavailable");
      connectButton.disabled = false;
      if (window.chr0m1umResetTurnstile) window.chr0m1umResetTurnstile();
    }
  });
  disconnectButton.addEventListener("click", disconnect);

  // Keep browser-native image/text dragging from stealing remote pointer gestures.
  viewport.style.touchAction = "none";
  viewport.style.userSelect = "none";
  viewport.addEventListener("dragstart", event => event.preventDefault());

  viewport.addEventListener("pointermove", event => {
    const now = performance.now();
    if (now - lastPointerAt < 40) return;
    lastPointerAt = now;
    const point = getNormalizedPoint(event);
    if (point) send({type:"pointer", ...point});
  });
  const mouseButtons = {0:"left",1:"middle",2:"right"};
  viewport.addEventListener("pointerdown", event => {
    viewport.focus();
    if (event.pointerType === "mouse" && event.button < 0) return;
    const point = getNormalizedPoint(event);
    if (!point) return;
    if (event.pointerType === "mouse" && event.button in mouseButtons) {
      try { viewport.setPointerCapture(event.pointerId); } catch {}
      send({type:"pointer", ...point});
      send({type:"pointer_button", action:"down", button:mouseButtons[event.button]});
    } else {
      send({type:"pointer", ...point});
      send({type:"pointer_button", action:"down", button:"left"});
    }
  });
  viewport.addEventListener("pointerup", event => {
    const point = getNormalizedPoint(event);
    if (point) send({type:"pointer", ...point});
    const button = event.pointerType === "mouse" ? mouseButtons[event.button] : "left";
    if (button) send({type:"pointer_button", action:"up", button});
    try { viewport.releasePointerCapture(event.pointerId); } catch {}
  });
  viewport.addEventListener("pointercancel", () => {
    for (const button of ["left","middle","right"]) send({type:"pointer_button",action:"up",button});
  });
  viewport.addEventListener("contextmenu", event => event.preventDefault());
  viewport.addEventListener("wheel", event => {
    event.preventDefault();
    send({type:"scroll",dx:event.deltaX,dy:event.deltaY});
  }, {passive:false});
  const keyNames = {
    " ":"space","Escape":"escape","Enter":"enter","Tab":"tab","Backspace":"backspace",
    "Delete":"delete","ArrowUp":"up","ArrowDown":"down","ArrowLeft":"left","ArrowRight":"right",
    "PageUp":"pageup","PageDown":"pagedown","Home":"home","End":"end",
    "Control":"ctrl","Meta":"winleft","Shift":"shift","Alt":"alt"
  };
  const codeNames = {
    Minus:"-",Equal:"=",BracketLeft:"[",BracketRight:"]",Backslash:"\\",
    Semicolon:";",Quote:"'",Backquote:"`",Comma:",",Period:".",Slash:"/"
  };
  function remoteKey(event) {
    if (event.code.startsWith("Key")) return event.code.slice(3).toLowerCase();
    if (event.code.startsWith("Digit")) return event.code.slice(5);
    if (event.code.startsWith("Numpad") && /^Numpad[0-9]$/.test(event.code)) return event.code.slice(6);
    if (codeNames[event.code]) return codeNames[event.code];
    const named = keyNames[event.key];
    if (named) return named;
    if (/^F([1-9]|1[0-2])$/.test(event.key)) return event.key.toLowerCase();
    return null;
  }
  viewport.addEventListener("keydown", event => {
    const key = remoteKey(event);
    if (!key || event.repeat) return;
    event.preventDefault();
    send({type:"keydown",key});
  });
  viewport.addEventListener("keyup", event => {
    const key = remoteKey(event);
    if (!key) return;
    event.preventDefault();
    send({type:"keyup",key});
  });
  viewport.addEventListener("blur", () => {
    for (const key of ["shift","ctrl","alt","winleft"]) send({type:"keyup",key});
  });
  connectButton.disabled = false;
  disconnectButton.disabled = true;
})();
