# Chr0m1um_24

Chr0m1um_24 is the control panel and remote desktop client for the Debian InstaBox VM.

## Active architecture

- **Pages panel:** `https://chr0m1um-24-panel.plat1num.dpdns.org`
- **API Worker:** `chr0m1um-vm-cc-api`
- **VM agent:** `/data/Chr0m1um/remote/vm_desktop_agent.py`
- **Transport:** authenticated WebSockets relayed by the `Chr0m1umRelay` Durable Object.
- **Authentication:** GitHub session + Cloudflare Turnstile + short-lived signed panel ticket; VM agent separately authenticates with `VM_AGENT_TOKEN`.

The old Colab browser bridge is not part of the active remote-desktop path. Historical Colab helper files remain in the repository for reference only.

## Panel features

- GitHub sign-in and Cloudflare Turnstile verification.
- Protected InstaBox VM status, start, stop, and operation polling.
- Interactive remote desktop with JPEG frames and absolute mouse/keyboard input.
- Explicit connection states: Authorizing, Connecting, Handshaking, Connected, Live, Reconnecting, and Disconnected.
- Automatic recovery from transient WebSocket and VM-agent disconnects while the short-lived panel ticket remains valid.

## Security boundaries

- The VM agent accepts only a bounded set of mouse, keyboard, and scroll events.
- It does **not** expose a remote shell, arbitrary command execution, file browser, or VM deletion endpoint.
- InstaBox API credentials, bridge signing secret, Turnstile secret, and VM agent token stay in Cloudflare/VM secret storage; never commit them.
- The panel ticket is short-lived. After expiry, a new Turnstile challenge is required.
- Keep the existing KV binding `RUNTIME_STATUS`, Durable Object binding `REMOTE_RELAY`, and Worker secrets intact.

## Operations and maintenance

See [runtime/REMOTE_DESKTOP.md](runtime/REMOTE_DESKTOP.md) for deployment and recovery, and [runtime/MAINTENANCE.md](runtime/MAINTENANCE.md) for the routine health-check and regression checklist.

## Validation

The GitHub Actions workflow validates JavaScript syntax, Worker module syntax, and Python agent compilation on each push and pull request. These checks do not replace an end-to-end test against the deployed Worker, Durable Object, Pages panel, and live VM.

## Change policy

- Changes to `worker/worker.js` require a separate deployment to the existing `chr0m1um-vm-cc-api` Worker after review.
- Pages files deploy through the existing Pages/GitHub integration after merge.
- VM agent changes must be copied to the VM and the existing `chr0m1um-agent.service` restarted.
- Do not automatically merge PRs or deploy infrastructure changes.
