# Chr0m1um VM runtime

The active runtime is the Debian InstaBox VM agent. Colab scripts in this directory are historical and are not used by the current CC remote-desktop connection.

## Active VM agent

- Source: `runtime/vm_desktop_agent.py`
- VM copy: `/data/Chr0m1um/remote/vm_desktop_agent.py`
- User service: `chr0m1um-agent.service`
- Token file: `/data/Chr0m1um/config/vm-agent-token` (owner-only permissions)
- Python environment: `/data/Chr0m1um/venv`

The agent polls the authenticated Worker for pending panel sessions, opens a runtime WebSocket, waits for confirmed panel pairing, and streams bounded JPEG frames. If the panel disconnects or pairing fails, it releases held input keys/buttons and returns to session discovery. Transient failures use bounded exponential retry backoff.

## Updating the VM agent

Review the change and merge its PR first. Then run the update commands from [REMOTE_DESKTOP.md](REMOTE_DESKTOP.md) on the VM. The procedure downloads to a temporary path, compiles before replacing the live copy, keeps a backup, and restarts only the existing user service.

## Logs and status

```bash
systemctl --user status chr0m1um-agent.service --no-pager
journalctl --user -u chr0m1um-agent.service -n 80 --no-pager
```

The agent must run inside the active graphical session and have access to its X11 display. Startup waits for a real X11 capture before importing PyAutoGUI. During streaming, a capture exception closes and rebuilds the MSS/X11 capture connection while retaining the current relay WebSocket session when recovery succeeds. A running systemd service alone does not prove that the panel is paired; the panel reports Connected only after the Durable Object confirms both WebSocket peers.

The reference user unit is [systemd/chr0m1um-agent.service](systemd/chr0m1um-agent.service). It waits for the X11 socket, while the Python agent performs the stronger capture-readiness check.

## Historical Colab files

`colab_agent.py`, `colab_remote_browser.py`, `colab_websocket_stream.py`, and related helpers are retained as historical artifacts. They are not imported or launched by the active VM agent.
