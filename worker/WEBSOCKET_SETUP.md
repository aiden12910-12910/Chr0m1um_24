# Chr0m1um WebSocket prototype setup

This prototype adds a separate text-only WebSocket connectivity test. It does not replace or modify the existing WebRTC bridge or telemetry.

## Cloudflare Worker binding

The Worker source exports the Durable Object class `Chr0m1umRelay`. The currently deployed API Worker does not yet have a Durable Objects binding, so the WebSocket test will return `websocket_relay_not_configured` until the binding and class migration are deployed.

Required deployment configuration:

- Binding name: `REMOTE_RELAY`
- Durable Object class: `Chr0m1umRelay`
- Storage: SQLite-backed Durable Object class
- First migration tag: `v1`, creating `Chr0m1umRelay`

The repository currently has no Wrangler configuration file. Add the binding and migration using the project's existing Cloudflare deployment workflow; do not introduce a new deployment configuration that could accidentally replace existing bindings. Preserve the existing `RUNTIME_STATUS` KV binding and all three Worker secrets (`PANEL_BRIDGE_SECRET`, `RUNTIME_INGEST_TOKEN`, and `TURNSTILE_SECRET`).

## Colab test

In a separate Colab cell, install the compatible WebSocket client and run:

```python
!pip -q install websockets==12.0
!wget -q -O /content/colab_websocket_test.py https://raw.githubusercontent.com/aiden12910-12910/Chr0m1um_24/main/runtime/colab_websocket_test.py
from google.colab import userdata
import os
os.environ["CHR0M1UM_RUNTIME_TOKEN"] = userdata.get("CHR0M1UM_RUNTIME_TOKEN")
from colab_websocket_test import run_websocket_test
await run_websocket_test()
```

Then sign in to the Chr0m1um panel, complete Turnstile, and click **Connect WebSocket test**. A successful test displays a two-way communication success message.

This test sends only short JSON text messages. JPEG/WebP frames and browser input are not part of this prototype yet.
