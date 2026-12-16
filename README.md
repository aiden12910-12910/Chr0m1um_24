# Chr0m1um_24

Chr0m1um control panel for the InstaBox VM.

## Current features

- GitHub sign-in and Cloudflare Turnstile verification.
- Protected InstaBox VM status, start, stop, and operation polling through the `chr0m1um-vm-cc-api` Worker.
- A remote desktop viewport placeholder for the upcoming VM-side display and input agent.

## Remote desktop direction

The old Colab-based WebRTC browser bridge and experimental JPEG/WebSocket viewer have been removed from the panel. Colab is no longer part of the runtime architecture.

The replacement will connect directly to the InstaBox VM through an authenticated outbound agent and a secure transport. The display will be rendered inside the panel viewport. Mouse movement will use normalized absolute coordinates (X/Y ratios from 0 to 1) mapped against the actual displayed image, allowing direct pointer repositioning without relative movement drift. Clicks and keyboard input will be separate authenticated input events.

The viewport is currently only a placeholder; remote display and input are not yet implemented.

## Security

- Keep InstaBox API keys and bridge secrets in Cloudflare Worker secrets.
- Do not expose arbitrary shell access through the panel.
- Do not add VM deletion controls.
- VM lifecycle operations require a signed short-lived ticket, GitHub session, and Turnstile verification.
