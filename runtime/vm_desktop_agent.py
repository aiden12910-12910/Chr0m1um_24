#!/usr/bin/env python3
"""Chr0m1um VM remote desktop agent.

Captures the active X11 desktop and relays JPEG frames through the authenticated
Chr0m1um Cloudflare Worker. Accepts only explicit mouse/keyboard input events;
it does not expose a shell, file browser, or VM lifecycle operations.
"""
from __future__ import annotations

import asyncio
import io
import json
import os
import signal
import sys
import time
from pathlib import Path

pyautogui = None  # Initialized only after the graphical display is ready.
import websockets
from PIL import Image
import mss

API_BASE = os.environ.get("CHR0M1UM_API_BASE", "https://chr0m1um-vm-cc-api.aidenliu2026.workers.dev").rstrip("/")
TOKEN_FILE = Path(os.environ.get("CHR0M1UM_AGENT_TOKEN_FILE", "/data/Chr0m1um/config/vm-agent-token"))
FPS = max(1, min(int(os.environ.get("CHR0M1UM_STREAM_FPS", "12")), 15))
JPEG_QUALITY = max(35, min(int(os.environ.get("CHR0M1UM_JPEG_QUALITY", "65")), 85))
MAX_FRAME_BYTES = 1_500_000
PAIRING_TIMEOUT_SECONDS = 35.0
pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0
PRESSED_KEYS: set[str] = set()
PRESSED_BUTTONS: set[str] = set()


def load_token() -> str:
    value = os.environ.get("CHR0M1UM_VM_AGENT_TOKEN", "").strip()
    if not value and TOKEN_FILE.exists():
        value = TOKEN_FILE.read_text(encoding="utf-8").strip()
    if len(value) < 32:
        raise RuntimeError("VM agent token is missing or too short. Store it in the protected token file.")
    return value


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": "Bearer " + token, "Accept": "application/json"}


async def discover_session(token: str) -> str:
    """Wait for the Worker/DO queue to push a session; no timed KV polling."""
    socket_url = API_BASE.replace("https://", "wss://").replace("http://", "ws://")
    socket_url += "/api/remote/agent-queue"
    async with websockets.connect(
        socket_url,
        additional_headers=auth_headers(token),
        max_size=64 * 1024,
        ping_interval=20,
        ping_timeout=45,
        close_timeout=5,
        compression=None,
        open_timeout=20,
    ) as ws:
        print("[Chr0m1um] Connected to the session event queue; waiting for a panel.")
        while True:
            raw = await ws.recv()
            if not isinstance(raw, str):
                continue
            try:
                message = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if message.get("type") != "session_available":
                continue
            session_id = message.get("session_id")
            if isinstance(session_id, str) and len(session_id) == 36:
                print(f"[Chr0m1um] Received session event {session_id[:8]}.")
                return session_id


def wait_for_x11(timeout: float = 180.0) -> tuple[int, int]:
    """Wait until the active X11 display accepts real image capture requests."""
    global pyautogui
    deadline = time.monotonic() + timeout
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        try:
            with mss.MSS(backend="xgetimage") as capture:
                monitor = capture.monitors[0]
                shot = capture.grab(monitor)
                width, height = int(shot.width), int(shot.height)
            if pyautogui is None:
                import pyautogui as desktop_input
                desktop_input.FAILSAFE = True
                desktop_input.PAUSE = 0
                pyautogui = desktop_input
            print(f"[Chr0m1um] X11 display ready; capture initialized at {width}x{height}.")
            return width, height
        except Exception as exc:
            last_error = exc
            time.sleep(2.0)
    raise RuntimeError(f"X11 display did not become capture-ready within {timeout:.0f}s: {last_error}")


def screen_size() -> tuple[int, int]:
    return wait_for_x11()


def capture_jpeg(capture) -> bytes:
    monitor = capture.monitors[0]
    shot = capture.grab(monitor)
    image = Image.frombytes("RGB", shot.size, shot.rgb)
    output = io.BytesIO()
    image.save(output, format="JPEG", quality=JPEG_QUALITY, optimize=False)
    return output.getvalue()


def handle_input(message: dict, width: int, height: int) -> None:
    kind = message.get("type")
    if kind == "pointer":
        x = message.get("x")
        y = message.get("y")
        if isinstance(x, (int, float)) and isinstance(y, (int, float)):
            px = max(0, min(width - 1, round(float(x) * (width - 1))))
            py = max(0, min(height - 1, round(float(y) * (height - 1))))
            pyautogui.moveTo(px, py, duration=0)
    elif kind == "pointer_button":
        action = message.get("action")
        button = message.get("button", "left")
        if button in ("left", "right", "middle") and action in ("down", "up"):
            if action == "down":
                pyautogui.mouseDown(button=button)
                PRESSED_BUTTONS.add(button)
            else:
                pyautogui.mouseUp(button=button)
                PRESSED_BUTTONS.discard(button)
    elif kind == "click":
        button = message.get("button", "left")
        if button in ("left", "right", "middle"):
            pyautogui.click(button=button)
    elif kind in ("keydown", "keyup"):
        key = message.get("key")
        allowed = {
            "enter", "tab", "escape", "backspace", "delete", "space",
            "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
            "shift", "ctrl", "alt", "winleft", "f1", "f2", "f3", "f4", "f5",
            "f6", "f7", "f8", "f9", "f10", "f11", "f12",
            "-", "=", "[", "]", "\\", ";", "'", "`", ",", ".", "/"
        }
        if isinstance(key, str) and (key.lower() in allowed or (len(key) == 1 and key.isalnum())):
            normalized = key.lower() if key.lower() in allowed else key.lower()
            if kind == "keydown":
                if normalized not in PRESSED_KEYS:
                    pyautogui.keyDown(normalized)
                    PRESSED_KEYS.add(normalized)
            else:
                if normalized in PRESSED_KEYS:
                    pyautogui.keyUp(normalized)
                    PRESSED_KEYS.discard(normalized)
    elif kind == "scroll":
        dx = max(-1200, min(1200, int(message.get("dx", 0))))
        dy = max(-1200, min(1200, int(message.get("dy", 0))))
        if dx:
            pyautogui.hscroll(int(dx / 120))
        if dy:
            pyautogui.scroll(int(-dy / 120))
    elif kind == "key":
        key = message.get("key")
        allowed = {
            "enter", "tab", "escape", "backspace", "delete", "space",
            "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
            "shift", "ctrl", "alt", "meta", "f1", "f2", "f3", "f4", "f5",
            "f6", "f7", "f8", "f9", "f10", "f11", "f12"
        }
        if isinstance(key, str) and (key.lower() in allowed or (len(key) == 1 and key.isprintable())):
            pyautogui.press(key.lower() if key.lower() in allowed else key)


async def run_session(session_id: str, token: str) -> None:
    socket_url = API_BASE.replace("https://", "wss://").replace("http://", "ws://")
    socket_url += "/api/remote/socket?role=runtime&session_id=" + session_id
    width, height = wait_for_x11()
    headers = auth_headers(token)
    async with websockets.connect(
        socket_url, additional_headers=headers, max_size=2 * 1024 * 1024,
        ping_interval=20, ping_timeout=45, close_timeout=5, compression=None, open_timeout=20
    ) as ws:
        paired = False
        pairing_deadline = time.monotonic() + PAIRING_TIMEOUT_SECONDS
        print(
            f"[Chr0m1um] Runtime socket opened for session {session_id[:8]}; "
            f"waiting up to {PAIRING_TIMEOUT_SECONDS:.0f}s for the panel."
        )

        async def mark_paired() -> None:
            nonlocal paired
            if paired:
                return
            paired = True
            await ws.send(json.dumps({
                "type": "agent_hello", "width": width, "height": height
            }))
            print(f"[Chr0m1um] Panel paired for session {session_id[:8]}; streaming desktop.")

        capture = mss.MSS(backend="xgetimage")
        try:
            frame_interval = 1.0 / FPS
            next_frame = time.monotonic()
            while True:
                    receive_timeout = 0.5 if not paired else 0.01
                    try:
                        raw = await asyncio.wait_for(ws.recv(), timeout=receive_timeout)
                        if isinstance(raw, str):
                            try:
                                message = json.loads(raw)
                                message_type = message.get("type")
                                if message_type == "relay_connected":
                                    if message.get("paired"):
                                        await mark_paired()
                                elif message_type == "peer_connected":
                                    if message.get("role") == "panel":
                                        await mark_paired()
                                elif message_type == "peer_disconnected":
                                    print(
                                        f"[Chr0m1um] Panel disconnected from session "
                                        f"{session_id[:8]}. Returning to session discovery."
                                    )
                                    return
                                elif message_type == "panel_hello":
                                    await mark_paired()
                                elif paired:
                                    handle_input(message, width, height)
                            except (ValueError, TypeError, pyautogui.FailSafeException) as exc:
                                if paired:
                                    await ws.send(json.dumps({
                                        "type": "input_error", "error": str(exc)[:160]
                                    }))
                    except asyncio.TimeoutError:
                        if not paired and time.monotonic() >= pairing_deadline:
                            print(
                                f"[Chr0m1um] Session {session_id[:8]} was not paired "
                                f"within {PAIRING_TIMEOUT_SECONDS:.0f}s; abandoning it "
                                "and returning to session discovery."
                            )
                            return

                    now = time.monotonic()
                if paired and now >= next_frame:
                    try:
                        frame = capture_jpeg(capture)
                        if len(frame) <= MAX_FRAME_BYTES:
                            await ws.send(frame)
                        next_frame = now + frame_interval
                    except Exception as exc:
                        print(
                            f"[Chr0m1um] X11 capture failed ({type(exc).__name__}: {exc}); "
                            "rebuilding capture connection.",
                            file=sys.stderr
                        )
                        try:
                            capture.close()
                        except Exception:
                            pass
                        capture = None
                        await asyncio.sleep(1.0)
                        width, height = await asyncio.to_thread(wait_for_x11, 60.0)
                        capture = mss.MSS(backend="xgetimage")
                        await ws.send(json.dumps({
                            "type": "agent_hello", "width": width, "height": height
                        }))
                        print("[Chr0m1um] X11 capture recovered; continuing the current relay session.")
                        next_frame = time.monotonic()
        finally:
            if capture is not None:
                try:
                    capture.close()
                except Exception:
                    pass
            for key in tuple(PRESSED_KEYS):
                try: pyautogui.keyUp(key)
                except Exception: pass
                PRESSED_KEYS.discard(key)
            for button in tuple(PRESSED_BUTTONS):
                try: pyautogui.mouseUp(button=button)
                except Exception: pass
                PRESSED_BUTTONS.discard(button)

async def main() -> None:
    token = load_token()
    print("[Chr0m1um] VM desktop agent starting. No shell-control endpoint is enabled.")
    retry_delay = 2.0
    while True:
        try:
            session_id = await discover_session(token)
            await run_session(session_id, token)
            retry_delay = 2.0
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            print(
                f"[Chr0m1um] Agent reconnecting after error: {type(exc).__name__}: {exc}; "
                f"retrying in {retry_delay:.0f}s",
                file=sys.stderr
            )
            await asyncio.sleep(retry_delay)
            retry_delay = min(30.0, retry_delay * 2.0)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\n[Chr0m1um] Agent stopped.")
