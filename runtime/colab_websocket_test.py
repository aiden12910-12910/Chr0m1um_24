"""Chr0m1um WebSocket transport smoke test for Google Colab.

This is an isolated connectivity test. It does not start Chromium, change the
existing WebRTC bridge, or touch telemetry.
"""
from __future__ import annotations

import asyncio
import json
import os
import urllib.error
import urllib.request

import websockets

API_BASE = "https://chr0m1um-24-api.aidenliu2026.workers.dev"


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
            "User-Agent": "Chr0m1um-Colab-WebSocket-Test/1.0",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"Worker HTTP {exc.code}") from exc


async def run_websocket_test(token: str | None = None):
    """Poll for a panel test session and echo safe test messages over WebSocket."""
    token = token or _token()
    print("[Chr0m1um] WebSocket test runtime started; waiting for the panel.")
    while True:
        try:
            pending = await asyncio.to_thread(_get_pending, token)
            if pending.get("pending") or not pending.get("session_id"):
                await asyncio.sleep(2)
                continue

            session_id = pending["session_id"]
            url = (
                API_BASE.replace("https://", "wss://")
                + "/api/remote/socket?role=runtime&session_id="
                + session_id
            )
            headers = {
                "Authorization": "Bearer " + token,
                "User-Agent": "Chr0m1um-Colab-WebSocket-Test/1.0",
            }
            print("[Chr0m1um] Panel session found; opening WebSocket.")
            try:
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
                        "message": "Colab WebSocket connected",
                    }))
                    print("[Chr0m1um] WebSocket open; waiting for panel message.")
                    async for raw in socket:
                        if not isinstance(raw, str) or len(raw) > 65536:
                            continue
                        try:
                            message = json.loads(raw)
                        except json.JSONDecodeError:
                            continue
                        if message.get("type") == "panel_hello":
                            await socket.send(json.dumps({
                                "type": "runtime_ack",
                                "message": "Two-way WebSocket communication works.",
                            }))
                            print("[Chr0m1um] Panel message received; acknowledgement sent.")
                        elif message.get("type") == "ping":
                            await socket.send(json.dumps({"type": "pong"}))
            except Exception as exc:
                print("[Chr0m1um] WebSocket session ended:", type(exc).__name__)
                await asyncio.sleep(2)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            print("[Chr0m1um] Session polling error:", type(exc).__name__)
            await asyncio.sleep(5)
