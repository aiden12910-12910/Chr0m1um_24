# Known Issues and Verification Queue

This file starts intentionally conservative. Only verified, reproducible issues belong in the confirmed section.

## Confirmed

- No open GitHub Issues existed when the Agent bootstrap branch was prepared (2026-12-21).
- The repository README identifies the live Pages panel, API Worker, Durable Object relay, and VM agent as separate components with separate operational boundaries.

## Needs verification

- Any reported WebSocket relay disconnect, desktop capture instability, VM-agent restart, or panel reconnect issue must be reproduced against the current code and current VM before being labeled confirmed.
- Historical conversation reports are leads only; check the current repository, workflow logs, and runtime evidence before treating them as current defects.

## Agent rule

For every new report, record:
1. Issue number and date.
2. Component suspected and evidence.
3. Reproduction status.
4. Tests performed.
5. Resolution or reason it remains open.

Do not store credentials, access tokens, private user data, or sensitive exploit payloads here.
