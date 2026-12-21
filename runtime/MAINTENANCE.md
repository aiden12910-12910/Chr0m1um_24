# Chr0m1um CC maintenance and regression checklist

The goal is low-touch operation with clear recovery, not a promise that a remote VM or third-party service can never fail.

## Routine health check

Run on the VM:

```bash
systemctl --user is-active chr0m1um-agent.service
systemctl --user status chr0m1um-agent.service --no-pager
journalctl --user -u chr0m1um-agent.service --since "24 hours ago" --no-pager
df -h /data
free -h
```

A healthy service should remain active and return to polling after a remote session ends. Review repeated errors, unexpected restarts, low disk space, and sustained memory growth.

## Regression test after a release

1. Open the panel and confirm the API status is online.
2. Sign in with an authorized GitHub account.
3. Complete Turnstile.
4. Connect the desktop. Confirm the state moves through Authorizing, Connecting, and Handshaking.
5. Confirm Connected appears only after the VM agent is paired.
6. Confirm Live appears only after the first JPEG frame is decoded.
7. Test mouse movement, left/right click, scrolling, ordinary typing, modifiers, and function keys.
8. Disconnect manually. Confirm the agent returns to session discovery and the panel says Disconnected.
9. Connect again. Repeat at least three times.
10. While connected, restart the agent service from a separate VM terminal. Confirm the panel leaves Live/Connected, the agent restarts, and the existing panel session returns to Handshaking and then Live.
11. Briefly interrupt the VM agent's network path only if safe to do so in a controlled test. Confirm retry behavior and that the panel never reports a false Connected state.
12. Leave a session open for at least 30 minutes; watch for frame stalls, memory growth, and repeated reconnects.
13. Test two separate browser clients in sequence. The relay supports one active socket per role per session; separate panel sessions use separate session IDs.

Do not run destructive VM lifecycle tests as part of routine remote-desktop validation.

## Recovery

- **Panel says Handshaking indefinitely:** inspect agent logs and confirm the VM desktop/X11 session is available.
- **Panel says Session expired:** complete a fresh Turnstile challenge and reconnect.
- **Agent service failed:** inspect the journal, verify the protected token file exists, and check Python dependencies/display access before restarting.
- **Repeated X11 capture errors:** the agent now rebuilds its MSS/X11 capture connection and keeps the current relay session if capture recovers. If recovery repeatedly fails, inspect whether the VM graphical session or X11 display is restarting.
- **Agent starts before the desktop:** compare the installed user unit with [systemd/chr0m1um-agent.service](systemd/chr0m1um-agent.service); the unit waits for the X11 socket and the agent verifies actual capture readiness before starting its queue connection.
- **Worker API unavailable:** check the existing Worker deployment and Cloudflare bindings; do not rotate secrets as a first troubleshooting step.
- **Frames stop but socket remains paired:** inspect agent logs and VM CPU/memory. A stale frame stream is not reported as Live indefinitely.

## Release safety

- Review the GitHub Actions syntax/compile checks.
- Review the PR diff and deployment instructions.
- Merge only after approval.
- Pages deploys from the repository integration; Worker deployment is a separate action.
- Update the VM agent only after merge, using the backup-and-compile procedure.
- Never auto-merge, auto-deploy, delete KV data, recreate Durable Objects, or rotate secrets during routine maintenance.
