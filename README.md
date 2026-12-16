# Chr0m1um_24

Chr0m1um control panel and remote desktop agent for the InstaBox VM.

## Panel features

- GitHub sign-in and Cloudflare Turnstile verification.
- Protected InstaBox VM status, start, stop, and operation polling through the `chr0m1um-vm-cc-api` Worker.
- Remote desktop viewport with JPEG screen streaming and proportional absolute mouse positioning.

## VM desktop agent

The old Colab/WebRTC browser bridge and experimental JPEG/WebSocket viewer have been removed. Remote desktop now connects directly to the InstaBox VM. The agent captures the active X11 desktop, streams JPEG frames through the authenticated Worker relay, and accepts only bounded mouse, click, scroll, and keyboard events. It does not expose a shell, arbitrary commands, file access, or VM deletion.

### Worker secret

Add a new Cloudflare Worker Secret named `VM_AGENT_TOKEN` to `chr0m1um-vm-cc-api`. Use a randomly generated value of at least 32 characters. Do not commit it or place it in frontend code. The same value is stored in the VM at `/data/Chr0m1um/config/vm-agent-token` with owner-only permissions.

### Install and run on the VM

Run these commands on the InstaBox Linux VM after the desktop/X11 session is available:

```bash
cd /data/Chr0m1um
mkdir -p config
chmod 700 config
nano config/vm-agent-token
chmod 600 config/vm-agent-token
python3 -m venv venv-agent
./venv-agent/bin/pip install -r <(curl -fsSL https://raw.githubusercontent.com/aiden12910-12910/Chr0m1um_24/main/runtime/requirements-vm-agent.txt)
curl -fsSL https://raw.githubusercontent.com/aiden12910-12910/Chr0m1um_24/main/runtime/vm_desktop_agent.py -o vm_desktop_agent.py
chmod 700 vm_desktop_agent.py
./venv-agent/bin/python vm_desktop_agent.py
```

The token entered in the file must exactly match the Cloudflare `VM_AGENT_TOKEN` secret. Keep the agent running only while remote desktop access is needed. If the VM has no active graphical X11 display, the agent will report an error; a display server/session must be configured before screen streaming can work.

### Mouse coordinate model

The panel converts the pointer position inside the letterboxed display into normalized coordinates `x,y` in the range 0–1. The VM agent maps those ratios to the current desktop pixel dimensions and uses absolute pointer positioning. This avoids accumulated relative-movement drift when the panel viewport is resized.

## Security

- Keep InstaBox API keys and bridge secrets in Cloudflare Worker secrets.
- The VM agent accepts only defined input events; there is no remote shell.
- Do not add VM deletion controls.
- Panel sessions require GitHub authentication, Turnstile verification, and a short-lived signed ticket.
- The VM agent authenticates separately with `VM_AGENT_TOKEN`.
