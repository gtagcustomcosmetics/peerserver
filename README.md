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

Append `?server=render` to compare with the original server.
Run `docker compose exec game node benchmark.cjs` to measure WebSocket round trips
from Docker to both relays. These are separate from headset measurements.

Compose enables RELAY_METRICS=1. Outside Compose this is off by default.
Run `docker compose logs -f -t relay` for authenticated session events,
profile names and WebSocket round trips in milliseconds every three seconds.
These logs are local to Docker. Treat player names as private.
Stop the public tunnel and remove test containers with
`docker compose --profile public down`. A new tunnel gets a new address.
