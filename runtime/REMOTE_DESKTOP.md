# Chr0m1um remote desktop operations

This is the active InstaBox VM remote-desktop deployment. It replaces the old Colab browser bridge.

## Components

- Pages panel: `chr0m1um-24-panel.plat1num.dpdns.org`
- API Worker: `chr0m1um-vm-cc-api`
- Durable Object class/binding: `Chr0m1umRelay` / `REMOTE_RELAY`
- Existing Durable Object binding: `REMOTE_RELAY` (session relay plus one named agent-queue object)
- Existing KV binding: `RUNTIME_STATUS` (retained for compatibility; remote-session discovery no longer reads or lists KV)
- VM service: `chr0m1um-agent.service`

## Required configuration

Keep the existing configuration unchanged unless a reviewed change specifically requires it:

- Worker secrets: `INSTABOX_API_KEY`, `PANEL_BRIDGE_SECRET`, `TURNSTILE_SECRET`, `VM_AGENT_TOKEN`
- Worker bindings: `REMOTE_RELAY`, `RUNTIME_STATUS`
- Pages secret: `PANEL_BRIDGE_SECRET` (same signing secret as the Worker)

Never put secret values in GitHub, browser JavaScript, issue comments, screenshots, or chat.

## Deploy sequence

1. Review and merge the Pages/Worker source PR.
2. Wait for the existing Cloudflare Pages GitHub integration to finish deploying the panel.
3. Deploy `worker/worker.js` separately to the **existing** `chr0m1um-vm-cc-api` Worker. Preserve all current secrets and bindings; do not create a replacement Worker or namespace.
4. Update the VM agent using the safe procedure below. The new agent waits on the pushed session-event WebSocket, so deploy the Worker first.
5. Run the end-to-end checklist in [MAINTENANCE.md](MAINTENANCE.md).

Merging GitHub code does not deploy the Worker or update the Python file already running on the VM.

## systemd user service reference

The maintained unit template is [systemd/chr0m1um-agent.service](systemd/chr0m1um-agent.service). It waits for the X11 socket before launching the agent. The Python agent additionally verifies that X11 accepts a real image capture before importing PyAutoGUI, so socket appearance alone is not treated as graphical readiness.

When updating an existing VM, compare the installed unit with this template before replacing it. Preserve the existing user, paths, environment, token file, and any local overrides. Do not blindly overwrite a working local unit.

## Safe VM agent update

Run on the InstaBox VM as the same Linux user that owns the existing service:

```bash
cd /data/Chr0m1um
mkdir -p remote/backups
cp remote/vm_desktop_agent.py "remote/backups/vm_desktop_agent.py.$(date +%Y%m%d-%H%M%S).bak"
curl -fL https://raw.githubusercontent.com/aiden12910-12910/Chr0m1um_24/main/runtime/vm_desktop_agent.py -o /tmp/vm_desktop_agent.py
venv/bin/python -m py_compile /tmp/vm_desktop_agent.py
install -m 700 /tmp/vm_desktop_agent.py remote/vm_desktop_agent.py
systemctl --user restart chr0m1um-agent.service
systemctl --user status chr0m1um-agent.service --no-pager
```

Only run this after the PR has been merged to `main`. The commands keep a timestamped backup, validate Python syntax before replacement, preserve the token file and virtual environment, and restart the existing service. They do not alter Cloudflare configuration or VM lifecycle state.

## Diagnose

```bash
systemctl --user status chr0m1um-agent.service --no-pager
journalctl --user -u chr0m1um-agent.service -n 80 --no-pager
```

Expected log flow for a successful connection:

1. Agent starts and opens one authenticated WebSocket to `/api/remote/agent-queue`.
2. The Durable Object pushes `session_available` when a panel opens; the agent does not poll KV or call `/api/vm/remote/next`.
3. `Runtime socket opened` appears with a short session prefix.
4. `Panel paired` appears only after the relay confirms the panel peer.
5. Desktop frames begin streaming.

The queue is stored in Durable Object storage. A session is acknowledged only after its session Durable Object confirms that both the panel and runtime WebSockets are open; accepting the runtime socket alone does not acknowledge it. If the runtime socket drops while the panel remains open, the relay requeues the session and notifies the agent. If the agent abandons an unpaired session or its queue WebSocket disconnects before pairing, the pending entry remains available when it reconnects, so the same session can be retried. Queue entries older than five minutes are discarded. The existing `RUNTIME_STATUS` KV binding remains configured, but this session-discovery path no longer calls KV `list`, `get`, `put`, or `delete`.

## Connection-state meanings

| Panel state | Meaning |
|---|---|
| Authorizing | GitHub session and Turnstile are being checked; a short-lived ticket is being issued. |
| Connecting | Browser is opening the panel WebSocket to the Worker/DO relay. |
| Handshaking | Panel socket is open, but a VM peer has not yet been confirmed. |
| Connected | Both panel and runtime peers have been confirmed by the Durable Object. |
| Live | A desktop frame has arrived. |
| Reconnecting | Browser WebSocket is recovering after a transient close. |
| Disconnected | User ended the session or no connection is active. |
| Session expired | The five-minute ticket expired; complete Turnstile again before reconnecting. |

A panel WebSocket HTTP 101 response alone is not a Connected state.

## Security behavior

- Only the panel role may present a signed short-lived ticket.
- Only the VM agent may connect to the pushed session queue and the runtime relay, using `VM_AGENT_TOKEN`.
- The Durable Object relays only between peers with the same session ID.
- Text input is constrained by the VM agent's event allowlist; frames and messages are size-limited.
- No shell, arbitrary code, file browsing, or VM deletion route is provided.
