"""Chr0m1um JPEG-over-WebSocket stream client for an existing Colab Playwright page.

This module reuses an already-running Chr0m1um browser bridge. It does not
launch/stop Chromium, modify WebRTC, or touch telemetry.
"""
from __future__ import annotations

import asyncio
import json
import os
import urllib.error
import urllib.request

import websockets

API_BASE = "https://chr0m1um-24-api.aidenliu2026.workers.dev"
MAX_FRAME_BYTES = 1_900_000


def _token() -> str:
    value = os.environ.get("CHR0M1UM_RUNTIME_TOKEN", "").strip()
    if not value:
        raise RuntimeError("Set CHR0M1UM_RUNTIME_TOKEN in Colab Secrets first.")
    return value


def _get_pending(token: str):
    request = urllib.request.Request(
        API_BASE + "/api/runtime/remote/ws-next",
        headers={
            "Authorization": "Bearer " + token,
            "User-Agent": "Chr0m1um-Colab-WebSocket-Stream/1.0",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"Worker HTTP {exc.code}") from exc


async def _stream_session(token: str, session_id: str, page, fps: float, quality: int):
    url = (
        API_BASE.replace("https://", "wss://")
        + "/api/remote/socket?role=runtime&session_id="
        + session_id
    )
    headers = {
        "Authorization": "Bearer " + token,
        "User-Agent": "Chr0m1um-Colab-WebSocket-Stream/1.0",
    }
    async with websockets.connect(
        url,
        extra_headers=headers,
        ping_interval=20,
        ping_timeout=20,
        close_timeout=5,
        max_size=2 * 1024 * 1024,
    ) as socket:
        await socket.send(json.dumps({
            "type": "runtime_hello",
            "message": "Chr0m1um JPEG stream connected",
        }))
        print("[Chr0m1um] WebSocket connected; streaming browser viewport.")
        interval = 1.0 / max(1.0, min(float(fps), 8.0))
        sent = 0
        warned_large = False

        async def send_frames():
            nonlocal sent, warned_large
            while True:
                started = asyncio.get_running_loop().time()
                frame = await page.screenshot(
                    type="jpeg",
                    quality=max(25, min(int(quality), 70)),
                    animations="disabled",
                    timeout=10000,
                )
                if len(frame) <= MAX_FRAME_BYTES:
                    await socket.send(frame)
                    sent += 1
                    if sent == 1 or sent % 30 == 0:
                        print(f"[Chr0m1um] JPEG frames sent: {sent}; latest frame: {len(frame):,} bytes.")
                elif not warned_large:
                    warned_large = True
                    print("[Chr0m1um] Frame exceeded the safe 1.9 MB relay limit; reduce viewport size.")
                elapsed = asyncio.get_running_loop().time() - started
                await asyncio.sleep(max(0, interval - elapsed))

        sender = asyncio.create_task(send_frames())
        try:
            async for raw in socket:
                if isinstance(raw, str):
                    try:
                        message = json.loads(raw)
                    except json.JSONDecodeError:
                        continue
                    if message.get("type") == "ping":
                        await socket.send(json.dumps({"type": "pong"}))
                    elif message.get("type") == "peer_disconnected":
                        print("[Chr0m1um] Panel disconnected.")
                        break
        finally:
            sender.cancel()
            try:
                await sender
            except asyncio.CancelledError:
                pass


_listener_running = False

async def run_websocket_stream(
    page,
    token: str | None = None,
    fps: float = 5,
    quality: int = 45,
):
    """Wait for panel sessions and stream JPEG screenshots from an existing page."""
    global _listener_running
    if page is None or not callable(getattr(page, "screenshot", None)):
        raise ValueError("Pass the existing Playwright page, normally bridge.page.")
    if _listener_running:
        raise RuntimeError(
            "The Chr0m1um stream listener is already running in this Colab runtime. "
            "Do not start a second copy; use the panel's Stop stream button, then reconnect."
        )
    token = token or _token()
    _listener_running = True
    print("[Chr0m1um] JPEG stream listener started; waiting for the panel.")
    try:
        while True:
            try:
                pending = await asyncio.to_thread(_get_pending, token)
                if pending.get("pending") or not pending.get("session_id"):
                    await asyncio.sleep(2)
                    continue
                session_id = pending["session_id"]
                print("[Chr0m1um] Panel session found; starting JPEG stream.")
                try:
                    await _stream_session(token, session_id, page, fps, quality)
                    print("[Chr0m1um] Panel stopped this stream; listener is ready for reconnect.")
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    print("[Chr0m1um] Stream session ended:", type(exc).__name__, str(exc)[:160])
                    await asyncio.sleep(2)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                # _get_pending reports Worker HTTP status without exposing credentials.
                detail = str(exc)[:240]
                print("[Chr0m1um] Session polling error:", type(exc).__name__, detail)
                if "Worker HTTP 401" in detail:
                    print("[Chr0m1um] Runtime authentication failed. Recheck the Colab Secret and Worker RUNTIME_INGEST_TOKEN match.")
                    await asyncio.sleep(15)
                else:
                    await asyncio.sleep(5)
    finally:
        _listener_running = False
