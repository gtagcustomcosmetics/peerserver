#!/bin/sh
set -eu
cd "$(dirname "$0")"
docker build -qt idrk-match-check .
docker run --rm --network none -v "$PWD/guards.test.js:/app/guards.test.js:ro" \
  -v "$PWD/movement.test.js:/app/movement.test.js:ro" \
  -v "$PWD/matches.test.js:/app/matches.test.js:ro" idrk-match-check \
  node --test security/events.test.js guards.test.js movement.test.js matches.test.js
