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
