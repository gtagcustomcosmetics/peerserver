// Wall time can jump when a VM synchronizes with its host. Use a monotonic
// clock for local intervals, including packet budgets and session freshness.
const elapsedMs = () => Math.floor(performance.now());
const { movementGuard } = require("./movement");
const movementMode = process.env.MOVEMENT_MODE ?? "observe";
const security = require("./security/events").events();
const record = security.record;
const perf=require("./security/performance");
const acceptPose = movementGuard({ mode:movementMode, log:(...args)=>{
  record("movementFlag");
  console.log(...args);
} });
const { packet, allowed } = require("./policy");
const request = (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(5000) });
const express = require("express");
const http = require("http");
const { ExpressPeerServer } = require("peer");
const { WebSocketServer } = require("ws");

const port = process.env.PORT || 9000;

// Public values (same ones the game uses). Can be overridden with Render environment variables.
const SB_URL = process.env.SUPABASE_URL || "https://pkuhosokggrecsanxjhz.supabase.co";
const SB_KEY = process.env.SUPABASE_KEY || "sb_publishable_gfP1L_g9W7GEueqdv0eOag_Wufcbh9t";
// Same as BASE_ID in the game: every lobby peer id starts with this.
const LOBBY_PREFIX = process.env.LOBBY_PREFIX || "web_tag-server1";
const sbHeaders = (token) => ({ apikey: SB_KEY, Authorization: "Bearer " + token });

const byUser = new Map();      // Supabase user id -> the one live (non-lobby) client for that account
const verified = new Map();    // peer id -> { client, uid, token, equip, at }  (only filled after the login checks out)
const bannedPeers = new Map(); // peer id -> true for a while after a ban kick, so players still connected to it can drop it

const lobbyMap=id=>require("./rooms")(id,LOBBY_PREFIX);
const isLobbyPeer=id=>!!lobbyMap(id);

function markBanned(id) {
  bannedPeers.set(id, true);
  const t = setTimeout(() => bannedPeers.delete(id), 10 * 60 * 1000);
  if (t.unref) t.unref();
}

// Ask Supabase whether this login token is real. Returns the user id, or null.
async function checkToken(token) {
  if (typeof token !== "string" || !token || token.length > 8192 || token === "none") return null;
  try {
    const r = await request(SB_URL + "/auth/v1/user", { headers: sbHeaders(token) });
    if (!r.ok) return null;
    const u = await r.json();
    return typeof u?.id === "string" && u.id ? u.id : null;
  } catch (e) {
    return null; // can't verify = no entry
  }
}

// Read this account's own profile row with its own token.
// Returns the row, {} if the account has no row yet (brand new), or null if the lookup failed.
async function getProfile(uid, token) {
  const profile = readProfile(uid, token);
  try { // bans made with the Ban button live in their own table
    const r = await request(SB_URL + "/rest/v1/bans?select=user_id&user_id=eq." + encodeURIComponent(uid), { headers: sbHeaders(token) });
    const row=await profile;
    if (!r.ok || !row) return null;
    const bans = await r.json();
    if (!Array.isArray(bans)) return null;
    if (Array.isArray(bans) && bans.length) row.role = "banned";
    return row;
  } catch (e) { return null; }
}

async function readProfile(uid, token) {
  const base = SB_URL + "/rest/v1/profiles?id=eq." + encodeURIComponent(uid) + "&select=";
  try {
    const fields = "role,roles,stick,badge";
    let r = await request(base + fields + ",username", { headers: sbHeaders(token) });
    if (r.status === 400) r = await request(base + fields, { headers: sbHeaders(token) });
    if (r.status === 400) r = await request(base + "role,roles", { headers: sbHeaders(token) }); // stick/badge columns not created yet
    if (!r.ok) return null;
    const rows = await r.json();
    return Array.isArray(rows) ? rows[0] || {} : null;
  } catch (e) {
    return null;
  }
}

// Same rules the game uses, so the server and the game always agree.
function equipOf(row) {
  const known = ["mod", "owner", "manager", "cc", "banned"];
  const role0 = known.includes(row.role) ? row.role : "player";
  const roles = Array.isArray(row.roles) ? row.roles.filter((x) => typeof x === "string") : [];
  if (!roles.includes(role0)) roles.push(role0);
  const banned = roles.includes("banned");
  const st = +row.stick, bd = +row.badge;
  const grant = r => !banned && (roles.includes("owner") || roles.includes(r));
  return {
    role: banned ? "banned" : role0,
    roles,
    stick: (st === 1 && grant("mod")) || (st === 2 && grant("manager")) ? st : 0,
    badge: (bd === 1 && grant("owner")) || (bd === 2 && grant("cc")) ? bd : 0,
    banned,
  };
}

// Tell the client why, then close its connection.
function kick(client, msg) {
  const id = client.getId();
  if (verified.get(id)?.client === client) {
    verified.delete(id);
    closeRelay(id);
  }
  try { client.send({ type: "ERROR", payload: { msg } }); } catch (e) {}
  try { client.getSocket().close(); } catch (e) {}
}

// ---------- report / kick / ban ----------
const REASONS = ["hate speech", "cheating", "griefing", "impersonation", "other"];
const KICK_MS = 10 * 60 * 1000;
const kickedUntil = new Map(); // account id -> time they may come back
const reportTimes = new Map(); // account id -> recent report times
const text = (s, n) => (typeof s === "string" ? s.slice(0, n) : "");
async function insert(table, row, token) {
  try {
    const r = await request(SB_URL + "/rest/v1/" + table, {
      method: "POST",
      headers: { ...sbHeaders(token), "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify(row),
    });
    if (!r.ok && r.status !== 409) console.log("Moderation write failed", table, r.status);
    return r.ok || r.status === 409; // 409 = already there
  } catch (e) { return false; }
}
function removeAccount(uid, msg, ms) {
  for (const [id, v] of [...verified]) {
    if (v.uid !== uid) continue;
    const ws = relays.get(id);
    if (ws) out(ws, { s: "kicked", msg, ms });
    if (!ms) markBanned(id);
    kick(v.client, msg);
  }
}
async function moderate(ws, m) {
  const say = (msg) => out(ws, { s: "modres", msg });
  const denied = msg => { record("moderationDenied"); return say(msg); };
  const me = verified.get(ws.peerId), them = verified.get(m.target);
  if (!me) return say("Please reconnect");
  if (!them || !ws.links.has(m.target)) return say("That player already left");
  if (me.uid === them.uid) return say("That's you");
  const mine = await getProfile(me.uid, me.token);
  if (!mine || !current(ws) || verified.get(m.target) !== them || !ws.links.has(m.target)) return say("Could not check your account");
  const roles = equipOf(mine).roles;
  const owner = roles.includes("owner"), mod = owner || roles.includes("mod");
  if (roles.includes("banned")) return removeAccount(me.uid, "banned", 0);

  if (m.act === "report") {
    if (!REASONS.includes(m.reason) || (m.reason === "other" && !mod)) return;
    const now = elapsedMs(), recent = (reportTimes.get(me.uid) || []).filter((t) => now - t < 10 * 60 * 1000);
    if (recent.length >= (mod ? 20 : 5)) return say("Too many reports, try again later");
    reportTimes.set(me.uid, [...recent, now]);
    const ok = await insert("reports", {
      reporter: me.uid, reporter_name: text(m.name, 20), target: them.uid, target_name: text(m.targetName, 20),
      reason: m.reason, details: mod ? text(m.text, 120) : "", lobby: text(m.lobby, 16),
    }, me.token);
    record(ok ? "reportFiled" : "moderationFailed");
    return say(ok ? "Report sent" : "Report could not be saved");
  }

  if ((m.act !== "kick" || !mod) && (m.act !== "ban" || !owner)) return denied("You can't do that");
  // the target's role: the newer of what we saw at login and a fresh read
  const theirs = await getProfile(them.uid, them.token);
  if (!theirs || !current(ws) || verified.get(m.target) !== them || !ws.links.has(m.target))
    return say("Could not verify players");
  const theirRoles = equipOf(theirs).roles;
  if (theirRoles.includes("owner") || (theirRoles.includes("mod") && !owner)) return denied("You can't do that to them");

  if (m.act === "kick") {
    const target = relays.get(m.target);
    if (target) out(target, { s: "lobbyRemoved" });
    kick(them.client, "lobby-removed");
    record("playerKicked");
    return say("Kicked");
  }
  const saved = await insert("bans", { user_id: them.uid, banned_by: me.uid, name: text(m.targetName, 20) }, me.token);
  if (!saved) kickedUntil.set(them.uid, elapsedMs() + KICK_MS);
  removeAccount(them.uid, "You were banned", saved ? 0 : KICK_MS);
  record(saved ? "playerBanned" : "moderationFailed");
  say(saved ? "Banned" : "Kicked, but the ban was NOT saved");
}

// ---------- game data relay: players send to the server, the server passes it on ----------
const metrics = require("./security/activity");
const relays = new Map(); // peer id -> socket
const out = (ws, o) => {
  if (ws.readyState !== 1) return;
  if ((o.s === "d" || o.s === "match") && ws.bufferedAmount > 256 * 1024) return; // slow connection: skip stale game data
  ws.send(JSON.stringify(o));
};
function unlink(ws, otherId) {
  if (!ws.links.delete(otherId)) return;
  const other = relays.get(otherId);
  if (other && other.links.delete(ws.peerId)) out(other, { s: "close", from: ws.peerId });
}
const publicCodes=require("./public-codes")(relays);
function closeRelay(id) {
  const ws = relays.get(id);
  if (!ws) return;
  [...ws.links].forEach((o) => unlink(ws, o));
  matches?.leave(ws);
  relays.delete(id);
  publicCodes.release(ws.room);
  ws.close();
}

// The id must already belong to a logged-in PeerJS client, and the login must be the same account.
const verifying=new Map();
async function relayAuth(id, token) {
  // The broker can open before account verification finishes.
  const pending=verifying.get(id);
  if(pending)await pending;
  for (let i = 0; i < 10; i++) {
    const v = verified.get(id);
    if (active(v)) {
      if (v.token === token) return v;
      // A browser can renew its session while the relay is reconnecting.
      if (v.reconnecting) return false;
      v.reconnecting = true;
      try {
        if (await checkToken(token) !== v.uid || !active(v)) return false;
        v.token = token;
        return v;
      } finally { v.reconnecting = false; }
    }
    if (v) return false;
    await new Promise((r) => setTimeout(r, 25));
    if(verifying.has(id))await verifying.get(id);
  }
  return false;
}

function active(v) {
  return v && v.client.getSocket()?.readyState === 1 && !v.equip.banned &&
    elapsedMs() >= (kickedUntil.get(v.uid) || 0) && elapsedMs() - v.checked < 60000;
}
function current(ws) {
  return relays.get(ws.peerId) === ws && verified.get(ws.peerId) === ws.account && active(ws.account);
}

// The original peer remains connected when it takes over a departed host's lobby.
function hostFor(ws) {
  const host = ws.room && verified.get(ws.room);
  return active(host) && host.uid === ws.account.uid;
}
async function recheck(id, v, token) {
  const previous = v.token;
  const uid = await checkToken(token);
  const row = uid === v.uid && await getProfile(uid, token);
  if (verified.get(id) !== v || v.token !== previous) return;
  if (!row) { record("accountCheckFailed"); return kick(v.client, "login required"); }
  const equip = equipOf(row);
  if (equip.banned) return removeAccount(uid, "banned", 0);
  Object.assign(v, { token, equip, name:row.username, at: elapsedMs(), checked: elapsedMs() });
}
setInterval(() => {
  for (const [id, v] of verified) {
    if (!active(v)) kick(v.client, "login required");
    else if (!v.checking && elapsedMs() - v.checked >= 30000) {
      v.checking = true;
      recheck(id, v, v.token).finally(() => { v.checking = false; });
    }
  }
}, 5000).unref();

const matches = (process.env.SERVER_MATCHES ?? "1") === "1"
  ? require("./matches").createMatches({ send:out, hostFor, current, blockedForRoom:room=>lobbyMap(room)==="M"?require("./contact-map").mountains:require("./contact-map") }) : null;
if (matches) setInterval(matches.tick,50).unref();



const relayServer = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 });
relayServer.on("connection", (ws) => {
  ws.links = new Set();
  ws.rates = Object.create(null);
  ws.peerId = null;
  ws.alive = true;
  let busy = false, count = 0, windowStart = elapsedMs();
  const authTimer = setTimeout(() => { if (!ws.peerId) ws.close(); }, 15000);
  ws.on("pong", () => { ws.alive = true; });
  ws.on("error", () => {});
  ws.on("message", async (buf) => {
    const now = elapsedMs();
    if (now - windowStart > 1000) { windowStart = now; count = 0; }
    if (++count > 300) { if(count===301) record("floodDisconnect"); return ws.close(1008); } // flood protection
    let m;
    try { m = JSON.parse(buf); } catch (e) { perf.count("Malformed JSON");record("invalidPacket"); return; }
    if (!m || typeof m !== "object") return;

    if (!ws.peerId) {
      if (busy || m.s !== "auth" || typeof m.id !== "string" || typeof m.token !== "string") return;
      busy = true;
      const account = await relayAuth(m.id, m.token);
      if (ws.readyState !== 1) return;
      if (!account || verified.get(m.id) !== account) { record("relayRejected"); return ws.close(); }
      ws.account = account;
      ws.room = account.room;
      ws.map=m.map===undefined?"F":m.map;
      if((ws.map!=="F"&&ws.map!=="M")||(ws.room&&lobbyMap(ws.room)!==ws.map)){
        record("relayRejected");return ws.close();
      }
      closeRelay(m.id); // a reconnect replaces the old socket
      ws.peerId = m.id;
      relays.set(m.id, ws);
      ws.authMs=account.authMs;
      clearTimeout(authTimer);
      out(ws, { s: "ready", matches:!!matches, code:publicCodes.codeFor(ws.room,ws.map) });
      if (matches && ws.room && !matches.join(ws)) return ws.close();
      if(m.probes===true){
        perf.challenge(ws,out);
        ws.probes=setInterval(()=>perf.challenge(ws,out),3000);
      }
      return;
    }

    if (!current(ws)) return ws.close();

    if(m.s==="echo"){perf.echo(ws,m.key);return}
    if(m.s==="joined"){
      if(ws.room && ws.joinMs==null && Number.isSafeInteger(m.ms) && m.ms>=0 && m.ms<=120000)ws.joinMs=m.ms;
      return;
    }
    if (m.s === "refresh") {
      if (m.token === ws.account.token || !allowed(ws, "refresh", 1, now) || ws.refreshing) return;
      ws.refreshing = true;
      try { await recheck(ws.peerId, ws.account, m.token); }
      finally { ws.refreshing = false; }
      return;
    }
    if (matches && m.s === "mode") {
      if (allowed(ws,"mode",2,now)) matches.mode(ws,m.mode);
      return;
    }
    if (m.s === "mod") {
      if (ws.moderating || !allowed(ws, "mod", 2, now)) return;
      ws.moderating = true;
      try { await moderate(ws, m); } catch (e) { record("moderationFailed"); }
      ws.moderating = false;
    } else if (m.s === "d" && Array.isArray(m.to)) {
      if (buf.length > 8192 || !allowed(ws, "data", 90, now)) {
        perf.count(buf.length>8192?"Oversize packet":m.d?.t==="s"?"Data cap · pose":"Data cap · other");
        return record("packetLimited");
      }
      const alias = typeof m.d?.id === "string" ? verified.get(m.d.id) : null;
      const peer = alias && alias.uid === ws.account.uid && alias.room === ws.room ? m.d.id : ws.peerId;
      if (matches && (m.d?.t === "g" || m.d?.t === "full")) return record("matchOverride");
      function forward(deferred=false){
        if(!current(ws)||ws.readyState!==1)return;
        let reason="Invalid game state";
        const data=packet(ws,m.d,hostFor(ws),peer,elapsedMs(),why=>{reason=why;return null});
        if(!data){
          perf.count(reason);
          if(reason==="Pose budget"){
            if(deferred)return perf.count("Delayed pose dropped");
            return perf.deferPose(ws,()=>forward(true),(1000-ws.rates.pose.credit)/30);
          }
          return record("invalidPacket");
        }
        if(data.t==="s"){perf.cancelPose(ws);perf.count("Accepted poses")}
        if (data.t === "s" && (!ws.room || !acceptPose(ws, data.p))) return;
        if (matches && data.t === "s") {
          if (!ws.member || !ws.links.size) return;
          matches.pose(ws,data);
        }
        new Set(m.to.slice(0, 16)).forEach((to) => {
          const other = ws.links.has(to) && relays.get(to);
          if (other && current(other)) out(other, { s: "d", from: ws.peerId,
            d:data });
        });
      }
      forward();
    } else if (m.s === "open" && typeof m.to === "string" && m.to !== ws.peerId) {
      const other = relays.get(m.to);
      if (!allowed(ws, "open", 20, now) || !other || !current(other) ||
          ws.map!==other.map || !other.room || (ws.room ? ws.room !== other.room : m.to !== other.room) ||
          ws.links.size >= 32 || other.links.size >= 32) return out(ws, { s: "nopeer", id: m.to });
      ws.room = other.room;
      if (matches && !matches.join(ws)) {
        ws.room = null;
        out(ws,{s:"opened",from:m.to});
        return out(ws,{s:"d",from:m.to,d:{t:"full"}});
      }
      ws.account.room = ws.room;
      ws.links.add(m.to);
      other.links.add(ws.peerId);
      out(other, { s: "conn", from: ws.peerId });
      out(ws, { s: "opened", from: m.to, code:publicCodes.codeFor(ws.room,ws.map) });
    } else if (m.s === "close" && typeof m.to === "string") {
      unlink(ws, m.to);
    }
  });
  ws.on("close", () => {
    clearTimeout(authTimer);
    clearInterval(ws.probes);perf.cancelPose(ws);
    if (ws.peerId && relays.get(ws.peerId) === ws) closeRelay(ws.peerId);
  });
});
// drop sockets that silently died (closed laptop, lost Wi-Fi)
setInterval(() => {
  relayServer.clients.forEach((ws) => {
    if (!ws.alive) return ws.terminate();
    ws.alive = false;
    if(ws.readyState===1) ws.ping();
  });
}, 10000).unref();

const origins = require("./security/origins").policy();
const app = express();
app.set("trust proxy", true);
// Bind only on the designated Render service, outside game CORS routes.
const alertFeed = require("./security/feed");
if (process.env.RENDER_EXTERNAL_HOSTNAME === alertFeed.host) {
  const snapshot=()=>metrics.activity(relays,current);
  let peak=0;
  setInterval(()=>{peak=Math.max(peak,snapshot().players)},1000).unref();
  alertFeed.install(app,security,undefined,()=>{
    const live=metrics.activity(relays,current,true);
    const result={...live,diagnostics:perf.reasons,peak:Math.max(peak,live.players)};
    peak=0;
    return result;
  });
  record("monitorStarted");
}
app.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
app.get("/", (req, res) => res.send("ok"));
app.get("/version", (req, res) => {
  const sha = process.env.RENDER_GIT_COMMIT;
  res.json({ contactMap:require("./contact-map").active, commit: /^[a-f0-9]{40}$/i.test(sha) ? sha : null, serverMatches: !!matches, movementMode });
});

// Apply one policy before PeerJS and the identity lookup. Health and
// signed monitor routes above do not expose player information.
app.use(origins.http(record));

// Internal Compose interface only. Never route through the public gateway.
if (process.env.LOCAL_SECURITY_FEED === "1") {
  http.createServer((req,res)=>{
    if(req.method !== "GET" || req.url !== "/snapshot") return res.writeHead(404).end();
    res.writeHead(200,{"Content-Type":"application/json","Cache-Control":"no-store"});
    const clients=[...relays.values()].filter(ws=>ws.readyState===1&&current(ws));
    const timing=clients.map(ws=>({username:metrics.displayName(ws.account.name),...perf.stats(ws)}));
    res.end(JSON.stringify({...security.snapshot(),timing,diagnostics:perf.reasons,players:new Set([...relays.values()]
      .filter(current).map(ws=>ws.account.uid)).size,started, movementMode,serverMatches:!!matches}));
  }).listen(9100);
}
const started=Date.now();
const httpServer = http.createServer(app);
let peerSocket = null;
const peerServer = ExpressPeerServer(httpServer, {
  path: "/",
  proxied: true,
  allow_discovery: false,
  corsOptions: { origin: false },
  // PeerJS would otherwise reject every other WebSocket path, so upgrades are routed by hand below.
  createWebSocketServer: (options) => {
    const wss = new WebSocketServer({ noServer: true });
    peerSocket = { wss, path: options.path };
    return wss;
  },
});
app.use("/peerjs", peerServer);

peerServer.on("connection", client=>{
  const id=client.getId();
  const check=verifyClient(client).catch(()=>kick(client,"could not verify account"));
  verifying.set(id,check);
  check.finally(()=>{if(verifying.get(id)===check)verifying.delete(id)});
});
async function verifyClient(client) {
  const id = client.getId();
  if(id.startsWith(LOBBY_PREFIX)&&!isLobbyPeer(id))return kick(client,"invalid room");
  const token = client.getToken();
  const authStart=performance.now();

  const uid = await checkToken(token);
  if (!uid) { record("loginRejected"); return kick(client, "login required"); }

  const row = await getProfile(uid, token);
  if (!row) { record("accountCheckFailed"); return kick(client, "could not verify account"); } // lookup failed: fail closed
  const equip = equipOf(row);
  if (equip.banned) { record("bannedJoin"); markBanned(id); return kick(client, "banned"); }

  const remaining = (kickedUntil.get(uid) || 0) - elapsedMs();
  if (remaining > 0) return kick(client, "kicked:" + remaining);
  kickedUntil.delete(uid);

  if (client.getSocket()?.readyState !== 1) return;
  bannedPeers.delete(id);
  client.uid = uid;
  verified.set(id, { client, uid, token, equip, authMs:Math.round(performance.now()-authStart), name:row.username, room:isLobbyPeer(id) ? id : null, checked:elapsedMs(), at: elapsedMs() });

  // One connection per account: the newest one wins, the older one is dropped.
  // Lobby peers (ids that carry the lobby name) are exempt: when the host leaves, another player's
  // second peer takes over the lobby on the same account, and the two must not kick each other.
  if (!isLobbyPeer(id)) {
    const old = byUser.get(uid);
    if (old && old !== client) kick(old, "replaced");
    byUser.set(uid, client);
  }
}

peerServer.on("disconnect", (client) => {
  const id = client.getId();
  const v = verified.get(id);
  if (v && v.client === client) { verified.delete(id); closeRelay(id); }
  if (client.uid && byUser.get(client.uid) === client) byUser.delete(client.uid);
});

// "Who is this connection really, and what may they wear?"  The game asks this instead of trusting the other player.
app.get("/who/lobby/:code", (req,res)=>{
  res.set("Cache-Control","no-store").json({slot:publicCodes.lookup(req.params.code)});
});
app.get("/who/:id", async (req, res) => {
  const id = req.params.id;
  if (bannedPeers.has(id)) return res.json({ banned: true });
  const v = verified.get(id);
  if (!active(v)) return res.status(404).json({});
  if (elapsedMs() - v.at > 10000) { // re-read at most every 10s, so role / stick / badge / ban changes show up quickly
    v.pendingProfile ??= getProfile(v.uid, v.token).finally(() => { v.pendingProfile = null; });
    const row = await v.pendingProfile;
    if (!row || verified.get(id) !== v) return res.status(503).json({});
    v.equip = equipOf(row);
    v.at = elapsedMs();
    if (v.equip.banned) {
      removeAccount(v.uid, "banned", 0);
      return res.json({ banned: true });
    }
  }
  const e = v.equip;
  res.json({ uid: v.uid, role: e.role, roles: e.roles, stick: e.stick, badge: e.badge });
});

httpServer.on("upgrade", (req, socket, head) => {
  const path = req.url.split("?")[0];
  const wss = path === "/relay" ? relayServer : peerSocket && path === peerSocket.path ? peerSocket.wss : null;
  if (!wss) return socket.destroy();
  if (!origins.accept(req.headers.origin)) {
    record("originDenied",req.headers.origin,path==="/relay"?"Relay":"PeerJS");
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

httpServer.listen(port, () => console.log("PeerServer running on port " + port));
