"use strict";

// World units and monotonic server milliseconds. Client poses arrive at ~15 Hz.
// PC arm launches cap at 7, VR launches at 12. Leave room for wall pushes,
// physical headset motion and snowball impulses. Falling caps at 60.
const SPEED = 18, FALL = 65, BURST = 5, GAP_MS = 15000;
const inside = ([x,y,z]) => Math.abs(x) <= 70 && Math.abs(z) <= 70 && y >= -35 && y <= 110;
// The rolling plain is at y=1.11 at the origin. Desktop resets and VR
// session exits both return here; never trust a client-supplied reset flag.
const spawn = ([x,y,z]) => Math.hypot(x,z) <= 2 && y >= 0 && y <= 4;

function inspect(state, p, now) {
  const gap = now - (state.seen ?? now);
  state.seen = now;
  if (gap >= GAP_MS) state.pos = null;
  if (!inside(p)) return "bounds";
  if (state.pos) {
    const [x,y,z] = state.pos;
    const dy = p[1]-y;
    const horizontal = Math.hypot(p[0]-x,p[2]-z);
    const travel = Math.hypot(horizontal,Math.max(0,dy));
    const fall = Math.max(0,-dy);
    const dt = Math.max(0,now-state.at)/1000;
    // Credit accrues only from elapsed time. A burst consumes the allowance;
    // subsequent packets in a batch do not receive new per-packet slack.
    const moveCredit = state.move + SPEED*dt;
    const fallCredit = state.fall + FALL*dt;
    if (travel > moveCredit || fall > fallCredit) {
      if (!spawn(p) || now - state.lastReset < 5000) {
        return travel > BURST + SPEED*dt || fall > BURST + FALL*dt ? "teleport" : "speed";
      }
      state.lastReset = now;
      state.move = state.fall = BURST;
    } else {
      state.move = Math.min(BURST,moveCredit-travel);
      state.fall = Math.min(BURST,fallCredit-fall);
    }
  } else {
    state.lastReset = -Infinity;
    state.move = state.fall = BURST;
  }
  state.pos = p;
  state.at = now;
  return null;
}

function movementGuard({mode="observe", clock=()=>performance.now(), log=console.log}={}) {
  if (!["observe","enforce"].includes(mode)) throw Error("Invalid MOVEMENT_MODE");
  const rooms = new Map();
  let nextSweep = 0, serial = 0;
  return function accept(ws, p) {
    const now = clock();
    if (now >= nextSweep) {
      for (const [key,state] of rooms) if (now-state.seen >= GAP_MS) rooms.delete(key);
      nextSweep = now+GAP_MS;
    }
    // Keep history across relay replacements and host migration within a room.
    const key = JSON.stringify([ws.account.uid,ws.room]);
    let state = rooms.get(key);
    if (!state) {
      state = { track:++serial, logged:{} };
      rooms.set(key,state);
    }
    const reason = inspect(state,p,now);
    if (!reason) return true;
    if (now-(state.logged[reason] ?? -Infinity) >= 5000) {
      state.logged[reason] = now;
      log("MOVEMENT",JSON.stringify({track:state.track,reason,mode}));
    }
    if (mode === "enforce") return false;
    // Observation follows what peers actually received. Preserve depleted
    // credit so sustained excessive speed remains detectable.
    if (inside(p)) {
      state.pos = p;
      state.at = now;
      state.move = state.fall = 0;
    }
    return true;
  };
}
module.exports = { movementGuard };
