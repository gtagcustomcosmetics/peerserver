"use strict";

const vector = (v, n) => Array.isArray(v) && v.length === n &&
  v.every(x => Number.isFinite(x) && Math.abs(x) <= 100000);
const ids = list => Array.isArray(list) && list.length <= 32 &&
  list.every(id => typeof id === "string" && id.length <= 128);
const control = new Set(["host", "g", "mesh", "peers", "full"]);

function allowed(ws, key, limit, now) {
  const bucket = ws.rates[key] ??= { start: now, count: 0 };
  if (now - bucket.start >= 1000) Object.assign(bucket, { start: now, count: 0 });
  return ++bucket.count <= limit;
}

// 30 poses/s with enough credit for six bunched packets (~200 ms).
function poseAllowed(ws, now) {
  const state = ws.rates.pose ??= { at:now, credit:6000 };
  state.credit = Math.min(6000, state.credit + 30*Math.max(0,now-state.at));
  state.at = Math.max(state.at, now);
  if (state.credit < 1000) return false;
  state.credit -= 1000;
  return true;
}

// Only a server-verified owner can activate SCAR. A zero clears stale playback.
function scar(equip,value) {
  return !equip.banned && equip.roles?.includes("owner") && (value===1 || value===true) ? 1 : 0;
}

function packet(ws, d, host, alias, now, reject=()=>null) {
  if (!d || typeof d.t !== "string") return reject("Missing message type");
  if(control.has(d.t) && !host)return reject("Host-only message");
  const { uid, equip } = ws.account;
  switch (d.t) {
    case "s":
      if (!vector(d.p,3) || !vector(d.h,6) ||
          !vector([d.r,d.hp,d.hr],3) || d.s !== 1) return reject("Invalid pose fields");
      if(!poseAllowed(ws,now))return reject("Pose budget");
      return { t:"s", p:d.p, h:d.h, r:d.r, hp:d.hp, hr:d.hr, s:1,
        ...(d.sp===undefined ? {} : {sp:scar(equip,d.sp)}) };
    case "hi":
    case "c": {
      const result = { t:d.t, stick:equip.stick, badge:equip.badge };
      if(d.spaz!==undefined) result.spaz=scar(equip,d.spaz);
      for (const key of ["hat","col","fur","shirt","cmic","cane"]) {
        result[key] = Number.isSafeInteger(d[key]) ? d[key] : 0;
      }
      if (d.t === "hi") Object.assign(result, {
        uid, id:alias, name:clean(d.name), seq:Number.isSafeInteger(d.seq) ? d.seq : 9999,
        lc:host && typeof d.lc === "string" && /^[A-Z0-9]{4}$/.test(d.lc) ? d.lc : undefined
      });
      return result;
    }
    case "role": return { t:"role", uid };
    case "n": return { t:"n", name:clean(d.name) };
    case "chat":
      if(typeof d.m!=="string" || d.m.length>60)return reject("Invalid chat");
      return allowed(ws,"chat",1,now)?{t:"chat",m:d.m}:reject("Chat rate");
    case "mesh":
    case "peers":
      return ids(d.ids) ? { t:d.t, ids:d.ids, seq:Number.isSafeInteger(d.seq) ? d.seq : undefined } : reject("Invalid peer list");
    case "g":
      if (!["free","tag","freeze"].includes(d.mode) || !["wait","play","over"].includes(d.phase) ||
          ![d.tagged,d.eliminated,d.frozen].every(ids)) return null;
      return { t:"g", mode:d.mode, phase:d.phase, ls:!!d.ls, tagged:d.tagged,
        eliminated:d.eliminated, frozen:d.frozen, winner:short(d.winner), msg:short(d.msg),
        hs:Number.isFinite(d.hs) ? d.hs : 0, ml:Number.isFinite(d.ml) ? d.ml : 0,
        ev:short(d.ev), v:short(d.v) };
    case "sb":
    case "sbp": {
      const key = d.t === "sb" ? "v" : "d";
      if(!vector(d.p,3)||!vector(d[key],3))return reject("Invalid snowball");
      return allowed(ws,"snow",30,now)
        ? { t:d.t, p:d.p, [key]:d[key], w:d.w === 1 ? 1 : 0 } : reject("Snowball rate");
    }
    case "sbh": return vector(d.h,2) ? { t:"sbh", h:d.h } : reject("Invalid held snowball");
    case "q": return Number.isSafeInteger(d.seq) ? { t:"q", seq:d.seq } : reject("Invalid join sequence");
    case "ka": case "full": case "host": return { t:d.t };
    default: return reject("Unknown message type");
  }
}
const short = value => typeof value === "string" ? value.slice(0,128) : null;
const clean = name => typeof name === "string" ? name.replace(/[\x00-\x1f\x7f]/g,"").slice(0,20) : "";
module.exports = { packet, allowed };
