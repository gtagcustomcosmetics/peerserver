# VR multiplayer test

Clone the matching branches into sibling directories.

```sh
git clone -b codex/vr-relay-test https://github.com/gtagcustomcosmetics/IDRKtesting
git clone -b codex/vr-relay-test https://github.com/gtagcustomcosmetics/peerserver
cd peerserver
docker compose up -d --build
```

Open http://127.0.0.1:18080/ locally. For a temporary public headset test run
`docker compose --profile public up -d` and get the HTTPS link from
`docker compose logs tunnel`. Anyone with the link can open the game.
Use a game email and password. The game uses the existing Supabase project and
changes to accounts and moderation affect that project. OAuth redirects may
require configuration for the temporary hostname.

Append `?server=render` to open the official production game for comparison.
Run `docker compose exec game node benchmark.cjs` to measure WebSocket round trips
from Docker to both relays. These are separate from headset measurements.

Compose enables RELAY_METRICS=1. Outside Compose this is off by default.
Run `docker compose logs -f -t relay` for authenticated session events,
profile names and WebSocket round trips in milliseconds every three seconds.
These logs are local to Docker. Treat player names as private.
Stop the public tunnel and remove test containers with
`docker compose --profile public down`. A new tunnel gets a new address.

## Movement detection

The relay checks body positions on the server. The default mode, `observe`,
logs unusual movements and forwards validly shaped poses. To enable filtering
in a Docker test environment after reviewing headset logs, run
`MOVEMENT_MODE=enforce docker compose up -d --build relay`. Recreate the relay
with `MOVEMENT_MODE=observe` to switch back. Recreating the relay interrupts
sessions. With the public profile, reload the gateway if the relay IP changes.
For Render use the same environment variable. Neither mode bans or kicks players.

Inspect `docker compose logs -t relay | grep MOVEMENT`. A temporary track number
groups a player's events within one room. Each reason is logged at most once
per five seconds per track. No coordinates or credentials are recorded.
Compare normal two-player sessions on PC and Quest, including fast climbing,
falls, VR entry and exit, and high latency, before enforcing. With no other
player present the game normally sends no poses.

- **bounds** checks the current rolling plain with headset offsets and fall margins.
- **teleport** checks movement between accepted samples using server elapsed time.
- **speed** checks repeated excess movement, carrying forward unused distance
  up to five world units. Horizontal and upward travel share 18 units/second.
  Downward movement allows 65 units/second. These are initial tuning values.
- A jump to the small spawn area is allowed once per five seconds for resets.
  A new track or a silence of 15 seconds starts a new in-bounds baseline.
  Rejected poses do not move the accepted position in enforce mode.

These tests cannot establish intent. Tracking is in memory and covers reported
body positions only. It does not prove collisions, hand reach or match outcomes.
Filtering does not move the local avatar back. Players can briefly see different
positions until a valid sample arrives.

Run `node --test movement.test.js` for the timing tests. The isolated relay test
in RELAY_REVIEW.md also checks pose delivery with enforcement enabled.

## Server-controlled matches

Use matching main checkouts for the game and relay. Server match control is
enabled by default. Set `SERVER_MATCHES=0` to restore host control. Check
`/version` for the running commit, serverMatches and movementMode. Reload both clients after changing the setting.
A client on the older Render relay continues to use its legacy host logic.

Join the same private room with separate accounts. The leaderboard should say
SERVER. The starred player can request Infection. With two or three players it
runs classic tag. Check the five-second head start, the brief tag-back delay
and both players' tag counts. With four players check infection and the
six-second restart. Freeze Tag requires at least three. Test thawing, two
seconds of immunity, and a host departure. Changing mode starts a five-minute
lock. A different private room has its own state.

The relay runs match logic at 20 Hz. It assigns roles, timestamps pose receipt,
checks body and hand proximity, pins frozen bodies, and sends state and
per-round counts over the authenticated relay. Scores are in memory and
reset on new rounds. There is no persistent win or reward system. Movement
observation continues to forward positions, but implausible or stale poses
cannot initiate tags. Positions still originate from devices. This is not a
server simulation of map collisions. One relay process owns each room.
Run `sh test-relay.sh` for the isolated match, movement and account tests.

## Local security monitoring

The Compose watch service serves http://127.0.0.1:19001/ on this computer.
It samples aggregate Docker relay events every ten seconds using an internal
port. Do not publish 9100 or route it or the dashboard through the tunnel.
The dashboard shows thresholds for one-minute windows across the relay.
It groups repeats for five minutes, keeps up to 1,000 alerts in the
security_history volume, and stores no names, account IDs or credentials.
The separate existing RELAY_METRICS diagnostic logs can contain display names.
A movement alert can reflect lag or tracking errors. A legacy game client
can also send ignored match messages. Review events before taking action.

Production checks run every five minutes and cover the Cloudflare game HTML,
Render version settings and a relay ping. These probes generate traffic and
can keep an idle service awake. They do not test authenticated gameplay. After three failed checks, watch records an
alert, then a recovery on the next successful check. A local network outage
can affect both production checks.

The optional local chat integration runs security/digest.py on the Mac. It
consumes unseen alerts up to 24 hours old and stores the cursor under
~/.local/state/webtag-monitor. To inspect without consuming, use the
dashboard. The chat schedule is device-specific. Docker must be running
for data collection. No email or external chat webhook is configured.

## Authenticated production monitoring

The Render relay serves only aggregate counters and a ring of the last 256
threshold events at POST /monitor/v1/alerts on the designated service.
A monitorStarted event marks each new process. No gameplay requests, IPs,
identities, message text or credentials are returned. The endpoint is read-only,
does not use browser cookies, and requires a fresh Ed25519 signature over a
fixed purpose, method, HTTPS URL, timestamp and unique request ID. Signatures
expire after one minute and are single-use within that process. Never log the
Authorization header. Access to this feed conveys no administrative rights.

Only the public verification key belongs in Git. The private key stays in
the watch container's persistent volume as /data/render-monitor.pem (0600).
RENDER_ALERTS=1 enables collection on that monitor only. Keep this volume
private and do not remove it on a routine Compose restart. To revoke access
replace the public key with a newly generated monitor public key and redeploy
the relay, or disable the endpoint. Update the local monitor with the matching
private key and verify signed collection. Never copy private key material
into a project checkout, chat, or build context.

The monitor polls once per minute. Three consecutive failed polls generate
a feed outage alert. A restart clears uncollected server events. The local
watcher deduplicates collected events in its volume. The chat digest looks
back 24 hours. These alerts are operational signals, not a durable audit log.


## Browser origins

The production game endpoints (PeerJS, identity lookup and gameplay WebSocket)
accept only `https://webtag.gtagcustomcosmetics.workers.dev`. Health, version
and signed alert polling remain separate. Browser origin checks supplement
the existing account and match checks. Non-browser clients control their own
headers. This policy does not prevent downloading the game.

Docker uses `http://127.0.0.1:18080` and `http://localhost:18080` only, plus
one optional HTTPS Quick Tunnel address. When the Quick Tunnel URL changes,
set TEST_GAME_ORIGIN in the Compose directory's .env file to the exact new
origin (no trailing slash). Recreate the relay and reload the gateway:

```sh
docker compose up -d --no-deps relay
docker compose --profile public exec gateway nginx -s reload
```

The gateway fills in the tunnel origin for same-origin browser GET and HEAD
reads when the browser omits it. WebSocket handshakes always require Origin.
The dashboard groups rejected origins across the relay; it never logs the URL.

## Contact checks

Docker builds and Render installs prepare the static collision map from the pinned public game asset. The generated map stays out of Git. For local builds run `node prepare-map.js ../IDRKtesting/Empty_Rolling_Plain.glb`. The fixture buffer holds the scoreboard and interior collision shapes appended after the map triangles. When the map or fixtures change, regenerate them from the matching game build, compare the full map hash and update both pins. Verify `contactMap` is true at `/version` after deployment.
