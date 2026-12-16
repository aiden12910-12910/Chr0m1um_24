"""Chr0m1um_24 telemetry-only Colab agent.
Reports basic runtime health to the dashboard. It does not expose a browser,
accept remote commands, or stream screen/input data.
Set CHR0M1UM_RUNTIME_TOKEN in Colab Secrets before running.
"""
import json
import os
import platform
import subprocess
import time
import urllib.request
import urllib.error

API = "https://chr0m1um-vm-cc-api.aidenliu2026.workers.dev/api/runtime/report"
TOKEN = os.environ.get("CHR0M1UM_RUNTIME_TOKEN")
INTERVAL = 30

if not TOKEN:
    raise RuntimeError("Set CHR0M1UM_RUNTIME_TOKEN in the environment/Colab Secrets first.")

def chromium_state():
    try:
        result = subprocess.run(
            ["bash", "-lc", "pgrep -f '[c]hrom(e|ium)' >/dev/null"],
            timeout=3, check=False
        )
        return "running" if result.returncode == 0 else "not_detected"
    except Exception:
        return "unknown"

def gpu_state():
    try:
        import torch
        if not torch.cuda.is_available():
            return "not_available"
        props = torch.cuda.get_device_properties(0)
        used = torch.cuda.memory_allocated(0) / (1024 ** 3)
        total = props.total_memory / (1024 ** 3)
        return f"{props.name}; allocated {used:.2f}/{total:.2f} GiB"
    except Exception:
        return "unknown"

def cpu_state():
    try:
        import psutil
        return f"{psutil.cpu_percent(interval=0.2):.1f}%"
    except Exception:
        return "unknown"

def memory_state():
    try:
        import psutil
        mem = psutil.virtual_memory()
        return f"{mem.percent:.1f}% ({mem.used / (1024**3):.2f}/{mem.total / (1024**3):.2f} GiB)"
    except Exception:
        return "unknown"

def send():
    payload = {
        "runtime_id": platform.node()[:80] or "colab-runtime",
        "chromium": chromium_state(),
        "gpu": gpu_state(),
        "cpu": cpu_state(),
        "memory": memory_state(),
    }
    request = urllib.request.Request(
        API,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {TOKEN}",
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        result = json.loads(response.read().decode("utf-8"))
        print("Telemetry sent:", result.get("received_at", "ok"), "|", payload)

print("Chr0m1um_24 telemetry agent started. Press Ctrl+C to stop.")
while True:
    try:
        send()
    except urllib.error.HTTPError as exc:
        print("API rejected telemetry:", exc.code, exc.read().decode("utf-8", "replace")[:300])
    except Exception as exc:
        print("Telemetry error:", type(exc).__name__, str(exc)[:200])
    time.sleep(INTERVAL)
