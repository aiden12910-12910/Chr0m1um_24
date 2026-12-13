# Chr0m1um JPEG WebSocket stream

This is the first image-stream milestone. It reuses the existing Colab Playwright
page and the already-deployed WebSocket Durable Object relay.

## Requirements

- The existing Chromium bridge must already be running in Colab and exposed as
  the notebook variable `bridge` (the bridge owns `bridge.page`).
- Keep the Colab runtime active.
- Do not run the old `run_websocket_test()` text-test loop at the same time:
  stop that cell first so it does not consume the next pending session.
- The Worker relay accepts binary messages up to 2 MiB. The stream client
  rejects JPEG frames larger than 1.9 MB before sending.
- Default stream target: 5 FPS, JPEG quality 45. The client caps requested
  frame rate at 8 FPS and quality at 70.

## Start the Colab stream

Stop the old text-only WebSocket test cell, but leave the existing Chromium
bridge cell running. Then run:

```python
!wget -q -O /content/colab_websocket_stream.py https://raw.githubusercontent.com/aiden12910-12910/Chr0m1um_24/main/runtime/colab_websocket_stream.py

from google.colab import userdata
from colab_websocket_stream import run_websocket_stream

await run_websocket_stream(
    bridge.page,
    token=userdata.get("CHR0M1UM_RUNTIME_TOKEN"),
    fps=5,
    quality=45,
)
```

This sends JPEG screenshots of the existing Playwright page viewport. It does
not launch or stop Chromium, change WebRTC, or modify telemetry.

## Connect the dashboard

Wait for the Pages deployment from `main` to finish. Open the Chr0m1um panel,
sign in with GitHub, complete Turnstile, and click **Connect live stream**.
The Remote browser area should display the JPEG frames.

Stop the stream by interrupting its Colab cell or using **Stop stream** in the
panel. The panel disconnect closes the current relay socket; the Colab client
will return to waiting for the next session.

## Scope

This milestone is one-way video only: Colab to panel. It does not yet send
mouse, keyboard, navigation, or other input events over WebSocket. The old
WebRTC bridge and telemetry reporter remain untouched.
