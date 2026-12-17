# Multiplayer access review

Reviewed the game relay at af5db2c and the browser protocol at bbe658e.
Scope covers the official relay. A copied client can still render a local game or connect to another service.

## Changes

- Account checks now reject failed or malformed ban lookups. Authenticated sessions are rechecked every 30–35 seconds. The relay drops stale verification after one minute and closes when its broker connection ends. Browser token renewals use a separate server-only message.
- Lobby membership starts with a host connection. Subsequent links must share the same room. Lobby controls require the verified account holding the lobby ID, including during host migration. Moderation requires a linked target and fresh account permissions.
- The relay derives identity and restricted equipment from verified records. It filters message types and fields, checks pose shapes and scale, and limits message sizes and rates.

## Remaining trust and rollout

- Supabase policies and grants were unavailable for review. Before rollout verify that users cannot change their own role grants, that the bans query actually returns their own ban, and that only authorized accounts can write bans. A successful empty query cannot distinguish no ban from a hidden row.
- An account service outage can interrupt gameplay. Check availability and request volume in staging. Each connected broker performs recurring account, profile and ban reads. Access-token revocation depends on Supabase. A client sign-out is not a guarantee of immediate token invalidation.
- Lobby owners still simulate matches. Movement checks now flag abnormal travel and optionally filter it (see README). The server does not simulate collisions, score or tag outcomes. Names remain display labels. The client still manages the ten-player roster.
- Voice signaling, database configuration, proxy logging and distributed traffic controls remain separate review areas. Avoid logging PeerJS query strings. Kick timers and connection limits are local to one process.
- Deploy the companion game refresh handler together with the server. Before production, exercise two headsets through public and private joins, host migration, token renewal and a normal match. Verify account lookups with a staging database. The isolated tests do not exercise live credentials, browser rendering or VR hardware.

## Local verification

Run these commands in the server checkout. The test uses mock accounts and loopback sockets inside an isolated container. Allow about 35 seconds for the periodic ban check.

```sh
docker build -t idrk-guard-test .
docker run --rm --network none -v "$PWD/guards.test.js:/app/guards.test.js:ro" idrk-guard-test node --test guards.test.js
```
