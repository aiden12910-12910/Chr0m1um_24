# Remote Chromium workspace

This directory documents the staged remote-browser implementation for Chr0m1um.

## Current milestone

The Panel now contains a remote-browser viewer area and a toolbar layout. Controls intentionally remain disabled until the authenticated transport is implemented and deployed. The page does not fake a live screen or claim that input is connected.

## Target design

- Chromium runs inside the user's own Google Colab runtime.
- The Colab agent captures the virtual display and publishes a WebRTC video track.
- The Panel receives the stream in a `<video>` element.
- Mouse and keyboard events are sent over a WebRTC data channel and applied only to that Chromium display.
- Signaling is brokered by the existing API Worker. The Colab ingestion token must remain in Colab Secrets and must never be sent to browser JavaScript.
- Panel signaling requests must be authorized by the existing GitHub session; CORS alone is not authorization.

## Required next implementation steps

1. Add authenticated, short-lived Panel connection tickets through Pages Functions.
2. Add one-time WebRTC offer/answer signaling routes to the existing Worker, with expiry and strict payload limits.
3. Add the Colab virtual-display + Chromium + WebRTC agent.
4. Wire the video element, address bar, browser navigation and input data channel.
5. Test with the real Colab runtime before enabling controls.

## Security boundaries

- Never expose `RUNTIME_INGEST_TOKEN`, GitHub OAuth secrets, or Turnstile secret in this repository or browser code.
- Do not expose a raw VNC/noVNC port to the public internet.
- Do not accept arbitrary shell commands from the Panel. The control channel is limited to browser input and explicitly supported browser actions.
- Expire pairing/signaling state quickly and bind it to the authenticated Panel session.
