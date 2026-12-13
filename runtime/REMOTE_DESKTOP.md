# Chr0m1um remote Chromium bridge

This milestone adds the Panel ticket endpoint, Worker signaling source, browser controls, and a Colab-side WebRTC bridge. It is intentionally opt-in: no VM is started or stopped by the website, and no arbitrary Python or shell execution is exposed.

## Required Cloudflare configuration

Add the same randomly generated secret (at least 32 characters) as a **Secret**, not a plain-text variable, in both:

- Pages project `chr0m1um-24-panel`: `PANEL_BRIDGE_SECRET`
- Worker `chr0m1um-24-api`: `PANEL_BRIDGE_SECRET`

Keep the existing Worker secrets and bindings:

- `RUNTIME_INGEST_TOKEN` (existing)
- `TURNSTILE_SECRET` (existing)
- KV binding `RUNTIME_STATUS` (existing)

Do not commit or paste any secret into the repository, notebook output, or browser code. The Pages function signs a five-minute ticket only after the existing GitHub session check. The Worker validates that ticket before accepting Panel signaling.

## Deploy the Worker source

The canonical Worker source is `worker/worker.js`. Deploy it to the existing Worker `chr0m1um-24-api` after reviewing the PR. Preserve the existing `RUNTIME_STATUS` KV binding and secrets. This source keeps the health, config, status, Turnstile, and telemetry routes while adding short-lived WebRTC signaling routes. Merging the Pages repository alone does **not** deploy this Worker.

## Prepare Colab

Run the following setup in a Colab cell:

```bash
!apt-get update -qq
!apt-get install -y -qq xvfb
!pip -q install playwright aiortc av mss numpy
!python -m playwright install chromium
```

In Colab Secrets, enable notebook access for the existing `CHR0M1UM_RUNTIME_TOKEN`. Then run:

```python
from google.colab import userdata
from runtime_colab_remote_browser import create_remote_browser
```

If importing from a downloaded file, use:

```python
from urllib.request import urlretrieve
urlretrieve(
    "https://raw.githubusercontent.com/aiden12910-12910/Chr0m1um_24/main/runtime/colab_remote_browser.py",
    "/content/colab_remote_browser.py",
)
from colab_remote_browser import create_remote_browser
bridge = await create_remote_browser(userdata.get("CHR0M1UM_RUNTIME_TOKEN"))
```

Keep the cell/runtime active. The web panel cannot reliably start or stop a Colab VM. Stop the bridge explicitly with `await bridge.stop()`.

## Network behavior and limitations

- WebRTC media is peer-to-peer. STUN is configured by the browser panel; some NAT/firewall combinations require a TURN relay, which is not included in this free baseline.
- The current signaling uses the existing KV namespace with short expiry. It is a simple single-session mailbox, not a high-throughput signaling service.
- Browser navigation is limited to public HTTP(S) destinations. The Colab route handler checks every browser request and blocks local/private/reserved destinations; navigation can fail on sites that rely on private network resources.
- The control channel supports navigation, back, forward, reload, pointer, click, wheel, key, and text actions only. It does not execute arbitrary code.
- The first connection implementation uses a single-session offer/answer exchange. It does not yet implement reconnection, multiple simultaneous viewers, or TURN credentials.
- A successful PR merge is not proof of live connectivity. Configure both secrets, deploy the Worker, start the Colab bridge, then test on the deployed Panel.
