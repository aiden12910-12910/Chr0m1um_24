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
  const fullscreenButton = $("desktop-fullscreen");
  if (!viewport || !connectButton) return;

  let socket = null;
  let ticket = "";
  let canvas = null;
  let canvasContext = null;
  let frameSize = {width: 0, height: 0};
  let pendingFrame = null;
  let decodingFrame = false;
  let lastPointerAt = 0;
  let paired = false;
  let manuallyDisconnected = true;
  let retryTimer = null;
  let retryCount = 0;
  let ticketExpiresAt = 0;
  let sessionId = "";
  let handshakeTimer = null;
  let frameWatchdog = null;
  let lastFrameAt = 0;
  let fpsWindowStartedAt = performance.now();
  let fpsFrames = 0;
  let fpsValue = 0;
  const fpsElement = $("desktop-fps");

  function setStatus(value) { status.textContent = value; const item = $("sys-desktop"); if (item) item.textContent = value; }
  function setDisplay(value) { displayStatus.textContent = value; }
  function setRuntimeBridge(value) {
    const bridge = $("runtime-bridge-state");
    if (bridge) bridge.textContent = value; const item = $("sys-agent"); if (item) item.textContent = value;
  }
  function send(data) {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
  }
  function ensureCanvas() {
    if (canvas) return;
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label", "Live Chr0m1um VM desktop");
    Object.assign(canvas.style, {
      width: "100%", height: "100%", position: "absolute", inset: "0",
      objectFit: "contain", background: "#05080e", userSelect: "none",
      pointerEvents: "none"
    });
    canvasContext = canvas.getContext("2d", {alpha: false});
    viewport.appendChild(canvas);
  }
  function showFrame(blob) {
    // Keep only the newest waiting frame; never build an unbounded decode queue.
    pendingFrame = blob;
    if (decodingFrame) return;
    decodingFrame = true;
    (async () => {
      try {
        while (pendingFrame) {
          const nextBlob = pendingFrame;
          pendingFrame = null;
          let bitmap;
          try {
            bitmap = await createImageBitmap(nextBlob);
            if (pendingFrame) continue;
            ensureCanvas();
            if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
              canvas.width = bitmap.width;
              canvas.height = bitmap.height;
            }
            frameSize.width = bitmap.width;
            frameSize.height = bitmap.height;
            canvasContext.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            setDisplay(frameSize.width + " × " + frameSize.height);
            if (placeholder) placeholder.hidden = true;
            lastFrameAt = Date.now();
            fpsFrames++;
            const fpsNow = performance.now();
            const fpsElapsed = fpsNow - fpsWindowStartedAt;
            if (fpsElapsed >= 1000) {
              fpsValue = fpsFrames * 1000 / fpsElapsed;
              if (fpsElement) fpsElement.textContent = fpsValue.toFixed(1);
              fpsFrames = 0;
              fpsWindowStartedAt = fpsNow;
            }
            retryCount = 0;
            setStatus("Live");
            setRuntimeBridge("Live");
            if (!frameWatchdog) {
              frameWatchdog = setInterval(() => {
                if (paired && lastFrameAt && Date.now() - lastFrameAt > 30000 && status.textContent === "Live") {
                  setStatus("Connected · stream paused");
                  setRuntimeBridge("Connected · stream paused");
                }
              }, 5000);
            }
          } finally {
            if (bitmap) bitmap.close();
          }
        }
      } catch (error) {
        console.warn("Could not decode remote desktop frame:", error);
      } finally {
        decodingFrame = false;
        // A frame may have arrived between the final loop check and this reset.
        if (pendingFrame) showFrame(pendingFrame);
      }
    })();
  }
  function getNormalizedPoint(event) {
    if (!canvas || !frameSize.width || !frameSize.height) return null;
    const rect = canvas.getBoundingClientRect();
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
    const session = await fetch("/api/session", {credentials:"same-origin",cache:"no-store"}).then(r=>r.json());
    if (!session.authenticated) throw new Error("Sign in with the authorized GitHub account first.");
    const response = await fetch("/api/remote/ticket", {
      method:"POST", credentials:"same-origin",
      headers:{"Content-Type":"application/json"},
      body:"{}"
    });
    const data = await response.json().catch(()=>({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "Could not authorize remote desktop.");
    ticketExpiresAt = Date.parse(data.expires_at) || Date.now() + 5 * 60 * 1000;
    sessionId = data.session_id;
    return data;
  }
  function setPaired() {
    if (paired) return;
    paired = true;
    if (handshakeTimer) clearTimeout(handshakeTimer);
    handshakeTimer = null;
    setStatus("Connected");
    setRuntimeBridge("Connected");
    send({type:"panel_hello"});
  }
  function scheduleReconnect(reason) {
    if (manuallyDisconnected) return;
    const delay = Math.min(15000, 1000 * Math.pow(2, retryCount++));
    setStatus("Reconnecting · " + Math.ceil(delay / 1000) + "s");
    setRuntimeBridge("Reconnecting");
    if (reason) console.warn("Chr0m1um remote desktop reconnecting:", reason);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(async () => {
      if (manuallyDisconnected) return;
      try {
        if (!ticket || Date.now() >= ticketExpiresAt - 30000) {
          setStatus("Refreshing session authorization");
          const issued = await issueTicket();
          ticket = issued.ticket;
          await requireRunningVm();
        }
        openSocket();
      } catch (error) {
        setStatus("Reconnect failed · retrying");
        setRuntimeBridge("Authorization or VM check failed");
        scheduleReconnect(error.message);
      }
    }, delay);
  }
  function openSocket() {
    if (manuallyDisconnected || !ticket || !sessionId) return;
    if (Date.now() >= ticketExpiresAt) {
      scheduleReconnect("Session ticket expired");
      return;
    }
    setStatus("Connecting");
    setRuntimeBridge("Connecting");
    const url = new URL("/api/remote/socket", API);
    url.protocol = "wss:";
    url.searchParams.set("role", "panel");
    url.searchParams.set("session_id", sessionId);
    url.searchParams.set("ticket", ticket);
    let current;
    try {
      current = new WebSocket(url.toString());
      socket = current;
      current.binaryType = "blob";
    } catch (error) {
      scheduleReconnect(error.message);
      return;
    }
    handshakeTimer = setTimeout(() => {
      if (socket !== current || paired) return;
      setStatus("Handshake timeout · reconnecting");
      setRuntimeBridge("No VM peer response · recovering session");
      try { current.close(4000, "Peer handshake timeout"); } catch {}
    }, 35000);
    current.addEventListener("open", () => {
      if (socket !== current) return;
      connectButton.disabled = true;
      disconnectButton.disabled = false;
      setStatus("Handshaking");
      setRuntimeBridge("Waiting for VM agent");
      send({type:"panel_hello"});
    });
    current.addEventListener("message", event => {
      if (socket !== current) return;
      if (typeof event.data !== "string") {
        if (!paired) setPaired();
        showFrame(event.data);
        return;
      }
      try {
        const data = JSON.parse(event.data);
        if (data.type === "relay_connected") {
          if (data.paired === true) setPaired();
          else {
            setStatus("Handshaking");
            setRuntimeBridge("Waiting for VM agent");
          }
        } else if (data.type === "peer_connected" && data.role === "runtime") {
          setPaired();
        } else if (data.type === "peer_disconnected" && data.role === "runtime") {
          paired = false;
          setStatus("Handshaking · VM reconnecting");
          setRuntimeBridge("VM disconnected · waiting to reconnect");
          setDisplay("Waiting for VM agent");
        } else if (data.type === "agent_hello") {
          setDisplay((data.width || "?") + " × " + (data.height || "?"));
          setPaired();
        } else if (data.type === "input_error") {
          console.warn("Remote input warning:", String(data.error || "unknown").slice(0, 120));
        }
      } catch (error) {
        console.warn("Ignored malformed remote desktop message:", error);
      }
    });
    current.addEventListener("close", event => {
      if (socket !== current) return;
      socket = null;
      paired = false;
      if (handshakeTimer) clearTimeout(handshakeTimer);
      handshakeTimer = null;
      if (manuallyDisconnected) {
        connectButton.disabled = false;
        disconnectButton.disabled = true;
        setStatus("Disconnected");
        setRuntimeBridge("Disconnected");
        pendingFrame = null;
        if (canvas) canvas.remove();
        canvas = null;
        canvasContext = null;
        frameSize = {width: 0, height: 0};
        if (placeholder) placeholder.hidden = false;
        setDisplay("Waiting for VM agent");
      } else {
        scheduleReconnect("WebSocket closed (" + event.code + ", clean=" + event.wasClean + ", reason=" + event.reason + ")");
      }
    });
    current.addEventListener("error", () => {
      if (socket !== current) return;
      setStatus("Connection error");
      setRuntimeBridge("Connection error");
    });
  }
  async function requireRunningVm() {
    const response = await fetch(API + "/vm/status", {
      method: "GET",
      cache: "no-store",
      headers: { "Authorization": "Bearer " + ticket }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) {
      throw new Error("Cannot verify VM state: " + (data.error || ("HTTP " + response.status)));
    }
    const machine = data.machine || data.result || data;
    const rawState = String(machine.status || machine.state || "").trim().toLowerCase();
    const vmState = $("sys-vm"); if (vmState) vmState.textContent = rawState ? rawState[0].toUpperCase() + rawState.slice(1) : "Unknown";
    if (["running", "started", "active"].includes(rawState)) return;
    if (["starting", "booting", "provisioning"].includes(rawState)) {
      throw new Error("VM is starting. Wait until it is running, then connect again.");
    }
    if (["stopped", "stopping", "terminated", "off", "offline", "deallocated"].includes(rawState)) {
      throw new Error("VM not started. Start the VM before connecting.");
    }
    throw new Error("Cannot verify that the VM is running (state: " + (rawState || "unknown") + ").");
  }
  async function connect() {
    if (!manuallyDisconnected || socket) return;
    manuallyDisconnected = false;
    retryCount = 0;
    connectButton.disabled = true;
    setStatus("Authorizing");
    setRuntimeBridge("Authorizing");
    try {
      const issued = await issueTicket();
      ticket = issued.ticket;
      await requireRunningVm();
      if (!manuallyDisconnected) openSocket();
    } catch (error) {
      manuallyDisconnected = true;
      connectButton.disabled = false;
      disconnectButton.disabled = true;
      setStatus("Error · " + error.message);
      setRuntimeBridge("Unavailable");
      ticket = "";
      sessionId = "";
      }
  }
  function disconnect() {
    manuallyDisconnected = true;
    paired = false;
    if (retryTimer) clearTimeout(retryTimer);
    if (handshakeTimer) clearTimeout(handshakeTimer);
    if (frameWatchdog) clearInterval(frameWatchdog);
    frameWatchdog = null;
    lastFrameAt = 0;
    fpsFrames = 0; fpsValue = 0; fpsWindowStartedAt = performance.now();
    if (fpsElement) fpsElement.textContent = "—";
    retryTimer = handshakeTimer = null;
    const current = socket;
    socket = null;
    ticket = "";
    sessionId = "";
    connectButton.disabled = false;
    disconnectButton.disabled = true;
    setStatus("Disconnected");
    setRuntimeBridge("Disconnected");
    pendingFrame = null;
    if (canvas) canvas.remove();
    canvas = null;
    canvasContext = null;
    frameSize = {width: 0, height: 0};
    if (placeholder) placeholder.hidden = false;
    setDisplay("Waiting for VM agent");
    if (current && current.readyState < WebSocket.CLOSING) {
      try { current.close(1000, "Panel disconnected"); } catch {}
    }
  }
  connectButton.addEventListener("click", connect);
  disconnectButton.addEventListener("click", disconnect);

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement === viewport) {
        await document.exitFullscreen();
      } else if (!document.fullscreenElement) {
        await viewport.requestFullscreen();
      }
    } catch (error) {
      console.warn("Fullscreen request was denied:", error);
    }
  }
  function syncFullscreenButton() {
    const active = document.fullscreenElement === viewport;
    if (!fullscreenButton) return;
    fullscreenButton.textContent = active ? "⛶ Exit fullscreen (Esc)" : "⛶ Fullscreen";
    fullscreenButton.setAttribute("aria-label", active ? "Exit fullscreen" : "Enter fullscreen");
    fullscreenButton.setAttribute("aria-pressed", String(active));
  }
  if (fullscreenButton) {
    fullscreenButton.addEventListener("pointerdown", event => event.stopPropagation());
    fullscreenButton.addEventListener("pointerup", event => event.stopPropagation());
    fullscreenButton.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      toggleFullscreen();
    });
  }
  document.addEventListener("fullscreenchange", syncFullscreenButton);
  document.addEventListener("fullscreenerror", syncFullscreenButton);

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
  // Amplify browser wheel deltas before the VM agent converts them to desktop scroll steps.
  // Normalize line/page wheel modes so sensitivity remains predictable.
  const WHEEL_SENSITIVITY = 4;
  viewport.addEventListener("wheel", event => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    send({
      type:"scroll",
      dx:event.deltaX * unit * WHEEL_SENSITIVITY,
      dy:event.deltaY * unit * WHEEL_SENSITIVITY
    });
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
