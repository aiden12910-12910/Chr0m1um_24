# Chr0m1um WebSocket prototype setup

This prototype adds a separate text-only WebSocket connectivity test. It does not replace or modify the existing WebRTC bridge or telemetry.

## Cloudflare Worker binding

The Worker source exports the Durable Object class `Chr0m1umRelay`. Before the WebSocket test can run, the deployed API Worker needs a Durable Objects binding:

- Binding name: `REMOTE_RELAY`
- Durable Object class: `Chr0m1umRelay`
- Namespace: create a new Durable Object namespace for this class.

The class must be activated with a migration named `v1` that creates the SQLite-backed class `Chr0m1umRelay`. If deploying with Wrangler, add the following to the existing Worker Wrangler configuration (preserving all existing KV bindings and secrets):

```toml
[[durable_objects.bindings]]
name = "REMOTE_RELAY"
class_name = "Chr0m1umRelay"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["Chr0m1umRelay"]
```

Do not replace the existing `RUNTIME_STATUS` KV binding or any secrets when adding this binding. The current Worker source still needs its existing KV binding and secrets.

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
