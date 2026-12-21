# Chr0m1um Architecture Memory

Last reviewed: 2026-12-21

## Confirmed repository architecture

- Repository: `aiden12910-12910/Chr0m1um_24`.
- Purpose: control panel and remote desktop client for the Debian InstaBox VM.
- Pages panel: `https://chr0m1um-24-panel.plat1num.dpdns.org`.
- API Worker: `chr0m1um-vm-cc-api`.
- VM agent runtime path documented in the repository README: `/data/Chr0m1um/remote/vm_desktop_agent.py`.
- Transport: authenticated WebSockets relayed by the `Chr0m1umRelay` Durable Object.
- Authentication: GitHub session, Cloudflare Turnstile, short-lived signed panel ticket; VM agent separately authenticates with `VM_AGENT_TOKEN`.

## Existing validation

`.github/workflows/validate.yml` checks:
- `remote-desktop.js` JavaScript syntax with Node.js 22.
- `worker/worker.js` module syntax.
- `runtime/vm_desktop_agent.py` Python compilation with Python 3.13.

## Important boundaries

- VM agent accepts a bounded set of mouse, keyboard, and scroll events.
- It does not expose a remote shell, arbitrary command execution, file browser, or VM deletion endpoint.
- Secrets and credentials remain in Cloudflare/VM secret storage.
- Worker, Pages, and VM changes require their documented separate deployment/restart procedures after review.
- The old Colab browser bridge is historical and is not part of the active remote-desktop path.

## Sources

These facts were copied from the repository's README as inspected on 2026-12-21. Verify current source files before relying on them for a code change.
