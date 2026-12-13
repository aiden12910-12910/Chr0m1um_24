"""Chr0m1um remote Chromium bridge for Google Colab.

Run only in a Colab runtime you own. The bridge accepts a narrow set of browser
navigation/input actions over WebRTC; it never accepts Python source or shell
commands from the dashboard.
"""
from __future__ import annotations

import asyncio
import ipaddress
import json
import os
import socket
import subprocess
import time
from urllib.parse import urlparse

import mss
import numpy as np
from aiortc import RTCPeerConnection, RTCConfiguration, RTCIceServer, RTCSessionDescription, VideoStreamTrack
from av import VideoFrame
from playwright.async_api import async_playwright

API_BASE = "https://chr0m1um-24-api.aidenliu2026.workers.dev"


def _public_http_url(value: str) -> str:
    if not isinstance(value, str) or len(value) > 2048:
        raise ValueError("Invalid URL")
    candidate = value.strip()
    if "://" not in candidate:
        candidate = "https://" + candidate
    parsed = urlparse(candidate)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Only public HTTP(S) URLs are allowed")
    host = parsed.hostname.rstrip(".").lower()
    if host in ("localhost", "localhost.localdomain") or host.endswith((".localhost", ".local", ".internal")):
        raise ValueError("Local and internal hosts are blocked")
    try:
        records = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError("Could not resolve destination host") from exc
    addresses = {record[4][0].split("%", 1)[0] for record in records}
    if not addresses:
        raise ValueError("Destination host did not resolve")
    for address in addresses:
        ip = ipaddress.ip_address(address)
        if not ip.is_global:
            raise ValueError("Private, loopback, link-local and reserved destinations are blocked")
    return candidate


class DisplayTrack(VideoStreamTrack):
    def __init__(self, display: str = ":99", fps: int = 12):
        super().__init__()
        self._sct = mss.mss()
        self._monitor = self._sct.monitors[1]
        self._fps = fps
        self._display = display

    async def recv(self):
        pts, time_base = await self.next_timestamp()
        shot = self._sct.grab(self._monitor)
        frame = np.asarray(shot)[:, :, :3]
        video = VideoFrame.from_ndarray(frame, format="bgr24")
        video.pts = pts
        video.time_base = time_base
        await asyncio.sleep(max(0, 1 / self._fps))
        return video

    def stop(self):
        try:
            self._sct.close()
        finally:
            super().stop()


class Chr0m1umRemoteBrowser:
    def __init__(self, token: str, api_base: str = API_BASE, display: str = ":99"):
        if not token:
            raise ValueError("Set CHR0M1UM_RUNTIME_TOKEN in Colab Secrets first")
        self.token = token
        self.api_base = api_base.rstrip("/")
        self.display = display
        self.pw = None
        self.browser = None
        self.context = None
        self.page = None
        self.pc = None
        self._task = None
        self._xvfb = None
        self._stopping = False

    def _headers(self):
        return {"Authorization": "Bearer " + self.token, "User-Agent": "Chr0m1um-Colab-Remote/1.0"}

    async def _request(self, method: str, path: str, **kwargs):
        import urllib.request
        import urllib.error
        data = kwargs.get("data")
        headers = self._headers()
        if data is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(data).encode()
        req = urllib.request.Request(self.api_base + path, data=data, headers=headers, method=method)
        def perform():
            try:
                with urllib.request.urlopen(req, timeout=20) as response:
                    return json.loads(response.read().decode())
            except urllib.error.HTTPError as exc:
                detail = exc.read().decode("utf-8", errors="replace")[:300]
                raise RuntimeError(f"Worker HTTP {exc.code}: {detail}") from exc
        return await asyncio.to_thread(perform)

    async def start(self):
        self._stopping = False
        os.environ["DISPLAY"] = self.display
        try:
            self._xvfb = subprocess.Popen(
                ["Xvfb", self.display, "-screen", "0", "1280x720x24", "-ac", "-nolisten", "tcp"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
            )
            await asyncio.sleep(2)
            if self._xvfb.poll() is not None:
                raise RuntimeError("Xvfb failed to start; install xvfb and check the Colab cell output")
        except FileNotFoundError as exc:
            raise RuntimeError("Xvfb is missing. Run: apt-get install -y xvfb") from exc

        self.pw = await async_playwright().start()
        self.browser = await self.pw.chromium.launch(
            headless=False,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-first-run"]
        )
        self.context = await self.browser.new_context(viewport={"width": 1280, "height": 720})
        await self.context.route("**/*", self._guard_request)
        self.page = await self.context.new_page()
        await self.page.goto("https://example.com", wait_until="domcontentloaded")
        self._task = asyncio.create_task(self._poll_offers())
        print("[Chr0m1um] Remote Chromium is ready; keep this Colab runtime active.")
        return self

    async def _guard_request(self, route):
        try:
            _public_http_url(route.request.url)
            await route.continue_()
        except Exception:
            await route.abort("blockedbyclient")

    async def _poll_offers(self):
        while not self._stopping:
            try:
                result = await self._request("GET", "/api/runtime/remote/next")
                if not result.get("pending") and result.get("session_id") and result.get("sdp"):
                    await self._handle_offer(result["session_id"], result["sdp"])
                await asyncio.sleep(1)
            except Exception as exc:
                # Include the HTTP status/error detail, but never print request headers or tokens.
                print("[Chr0m1um] signaling poll:", type(exc).__name__, str(exc)[:240])
                await asyncio.sleep(4)

    async def _handle_offer(self, session_id: str, sdp: str):
        if self.pc:
            await self.pc.close()
        config = RTCConfiguration(iceServers=[RTCIceServer(urls=["stun:stun.l.google.com:19302"])])
        pc = RTCPeerConnection(configuration=config)
        self.pc = pc
        pc.addTrack(DisplayTrack(self.display))

        @pc.on("datachannel")
        def on_datachannel(channel):
            @channel.on("message")
            def on_message(message):
                asyncio.create_task(self._handle_command(channel, message))

        await pc.setRemoteDescription(RTCSessionDescription(sdp=sdp, type="offer"))
        answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        await self._wait_ice_complete(pc)
        await self._request("POST", "/api/runtime/remote/answer", data={
            "session_id": session_id, "sdp": pc.localDescription.sdp
        })

    async def _wait_ice_complete(self, pc, timeout=12):
        started = time.monotonic()
        while pc.iceGatheringState != "complete" and time.monotonic() - started < timeout:
            await asyncio.sleep(0.1)

    async def _handle_command(self, channel, raw):
        try:
            if not isinstance(raw, str) or len(raw) > 4096:
                return
            command = json.loads(raw)
            action = command.get("action")
            if action == "navigate":
                url = _public_http_url(command.get("url", ""))
                await self.page.goto(url, wait_until="domcontentloaded", timeout=30000)
            elif action == "back":
                await self.page.go_back(wait_until="domcontentloaded", timeout=15000)
            elif action == "forward":
                await self.page.go_forward(wait_until="domcontentloaded", timeout=15000)
            elif action == "reload":
                await self.page.reload(wait_until="domcontentloaded", timeout=30000)
            elif action == "pointer":
                x, y = float(command.get("x", 0)), float(command.get("y", 0))
                if 0 <= x <= 1280 and 0 <= y <= 720:
                    await self.page.mouse.move(x, y)
            elif action == "click":
                x, y = float(command.get("x", 0)), float(command.get("y", 0))
                if 0 <= x <= 1280 and 0 <= y <= 720:
                    await self.page.mouse.click(x, y)
            elif action == "wheel":
                await self.page.mouse.wheel(float(command.get("dx", 0)), float(command.get("dy", 0)))
            elif action == "key":
                key = str(command.get("key", ""))[:32]
                if key in {"Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Control", "Shift", "Alt", " "} or (len(key) == 1 and key.isprintable()):
                    await self.page.keyboard.press(key)
            elif action == "text":
                value = str(command.get("text", ""))[:1000]
                await self.page.keyboard.insert_text(value)
            channel.send(json.dumps({"ok": True, "url": self.page.url, "title": await self.page.title()}))
        except Exception as exc:
            try:
                channel.send(json.dumps({"ok": False, "error": str(exc)[:180]}))
            except Exception:
                pass

    async def stop(self):
        self._stopping = True
        if self._task:
            self._task.cancel()
        if self.pc:
            await self.pc.close()
        if self.browser:
            await self.browser.close()
        if self.pw:
            await self.pw.stop()
        if self._xvfb:
            self._xvfb.terminate()
            self._xvfb.wait(timeout=5)
        print("[Chr0m1um] Remote browser bridge stopped.")


async def create_remote_browser(token: str | None = None):
    """Start bridge using a token read from Colab Secrets by the caller."""
    return await Chr0m1umRemoteBrowser(token or os.environ.get("CHR0M1UM_RUNTIME_TOKEN", "")).start()
