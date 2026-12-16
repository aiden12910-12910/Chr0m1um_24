# Chr0m1um_24

A static first-version control-panel interface for the Chr0m1um browser-runtime experiment.

## Current status

- Dashboard UI: implemented in `index.html`
- Runtime/API connection: not implemented
- GitHub OAuth: not configured
- Cloudflare Turnstile: not configured
- Live CPU, memory, GPU, and Chromium telemetry: not connected

The dashboard intentionally displays **Unknown** or **Not configured** until verified data sources are available. It does not simulate runtime health or resource usage.

## Preview

Open `index.html` locally or deploy the repository as a static site (for example, with GitHub Pages or Cloudflare Pages).

## Planned work

1. Refine the dashboard and section layouts.
2. Define a safe runtime status API and data contract.
3. Add GitHub OAuth on the server side.
4. Add server-validated Cloudflare Turnstile.
5. Connect verified runtime and browser telemetry.

Never place OAuth client secrets, API tokens, or other credentials in frontend files.


## InstaBox VM control

The panel's VM controls use the separate Cloudflare Worker `chr0m1um-vm-cc-api`. The Worker keeps the InstaBox API key in a Cloudflare Secret and only accepts short-lived signed tickets issued after the panel's GitHub session and Turnstile checks. It exposes VM status, start, stop, info, and operation polling; it deliberately has no machine deletion or arbitrary shell endpoint.

Worker source is mirrored in `worker/worker.js`. Configure `INSTABOX_API_KEY`, `PANEL_BRIDGE_SECRET`, `RUNTIME_INGEST_TOKEN`, and `TURNSTILE_SECRET` as Worker secrets. The configured machine ID is kept server-side in the Worker source.


## InstaBox VM control

The panel's VM controls use the separate Cloudflare Worker `chr0m1um-vm-cc-api`. The Worker keeps the InstaBox API key in a Cloudflare Secret and only accepts short-lived signed tickets issued after the panel's GitHub session and Turnstile checks. It exposes VM status, start, stop, info, and operation polling; it deliberately has no machine deletion or arbitrary shell endpoint.

Worker source is mirrored in `worker/worker.js`. Configure `INSTABOX_API_KEY`, `PANEL_BRIDGE_SECRET`, `RUNTIME_INGEST_TOKEN`, and `TURNSTILE_SECRET` as Worker secrets. The configured machine ID is kept server-side in the Worker source.
