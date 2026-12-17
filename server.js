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

const isLobbyPeer = (id) => String(id).startsWith(LOBBY_PREFIX);
function markBanned(id) {
  bannedPeers.set(id, true);
  const t = setTimeout(() => bannedPeers.delete(id), 10 * 60 * 1000);
  if (t.unref) t.unref();
}

// Ask Supabase whether this login token is real. Returns the user id, or null.
async function checkToken(token) {
  if (!token || token === "none") return null;
  try {
    const r = await fetch(SB_URL + "/auth/v1/user", { headers: sbHeaders(token) });
    if (!r.ok) return null;
    const u = await r.json();
    return u && u.id ? u.id : null;
  } catch (e) {
    return null; // can't verify = no entry
  }
}

// Read this account's own profile row with its own token.
// Returns the row, {} if the account has no row yet (brand new), or null if the lookup failed.
async function getProfile(uid, token) {
  const row = await readProfile(uid, token);
  if (!row) return row;
  try { // bans made with the Ban button live in their own table
    const r = await fetch(SB_URL + "/rest/v1/bans?select=user_id&user_id=eq." + encodeURIComponent(uid), { headers: sbHeaders(token) });
    const bans = r.ok ? await r.json() : [];
    if (Array.isArray(bans) && bans.length) row.role = "banned";
  } catch (e) {}
  return row;
}

async function readProfile(uid, token) {
  const base = SB_URL + "/rest/v1/profiles?id=eq." + encodeURIComponent(uid) + "&select=";
  try {
    const fields = "role,roles,stick,badge";
    let r = await fetch(base + fields + (process.env.RELAY_METRICS === "1" ? ",username" : ""), { headers: sbHeaders(token) });
    if (!r.ok) r = await fetch(base + "role,roles", { headers: sbHeaders(token) }); // stick/badge columns not created yet
    if (!r.ok) return null;
    const rows = await r.json();
    return (Array.isArray(rows) && rows[0]) || {};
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
  return {
    role: banned ? "banned" : role0,
    roles,
    stick: st === 1 || st === 2 ? st : 0,
    badge: bd === 1 || bd === 2 ? bd : 0,
    banned,
  };
}

// Tell the client why, then close its connection.
function kick(client, msg) {
  closeRelay(client.getId());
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
    const r = await fetch(SB_URL + "/rest/v1/" + table, {
      method: "POST",
      headers: { ...sbHeaders(token), "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify(row),
    });
    if (!r.ok && r.status !== 409) console.log("insert into " + table + " failed", r.status, await r.text());
    return r.ok || r.status === 409; // 409 = already there
  } catch (e) { return false; }
}
function removeAccount(uid, msg, ms) {
  for (const [id, v] of [...verified]) {
    if (v.uid !== uid) continue;
    const ws = relays.get(id);
    if (ws) out(ws, { s: "kicked", msg, ms });
    if (!ms) markBanned(id);
    verified.delete(id);
    kick(v.client, msg);
  }
}
async function moderate(ws, m) {
  const say = (msg) => out(ws, { s: "modres", msg });
  const me = verified.get(ws.peerId), them = verified.get(m.target);
  if (!me) return say("Please reconnect");
  if (!them) return say("That player already left");
  if (me.uid === them.uid) return say("That's you");
  const mine = await getProfile(me.uid, me.token);
  if (!mine) return say("Could not check your account");
  const roles = equipOf(mine).roles;
  const owner = roles.includes("owner"), mod = owner || roles.includes("mod");
  if (roles.includes("banned")) return;

  if (m.act === "report") {
    if (!REASONS.includes(m.reason) || (m.reason === "other" && !mod)) return;
    const now = Date.now(), recent = (reportTimes.get(me.uid) || []).filter((t) => now - t < 10 * 60 * 1000);
    if (recent.length >= (mod ? 20 : 5)) return say("Too many reports, try again later");
    reportTimes.set(me.uid, [...recent, now]);
    const ok = await insert("reports", {
      reporter: me.uid, reporter_name: text(m.name, 20), target: them.uid, target_name: text(m.targetName, 20),
      reason: m.reason, details: mod ? text(m.text, 120) : "", lobby: text(m.lobby, 16),
    }, me.token);
    return say(ok ? "Report sent" : "Report could not be saved");
  }

  if ((m.act !== "kick" || !mod) && (m.act !== "ban" || !owner)) return say("You can't do that");
  // the target's role: the newer of what we saw at login and a fresh read
  const theirs = await getProfile(them.uid, them.token);
  const theirRoles = theirs ? equipOf(theirs).roles : them.equip.roles;
  if (theirRoles.includes("owner") || (theirRoles.includes("mod") && !owner)) return say("You can't do that to them");

  if (m.act === "kick") {
    kickedUntil.set(them.uid, Date.now() + KICK_MS);
    removeAccount(them.uid, "You were kicked (10 min)", KICK_MS);
    return say("Kicked");
  }
  const saved = await insert("bans", { user_id: them.uid, banned_by: me.uid, name: text(m.targetName, 20) }, me.token);
  if (!saved) kickedUntil.set(them.uid, Date.now() + KICK_MS);
  removeAccount(them.uid, "You were banned", saved ? 0 : KICK_MS);
  say(saved ? "Banned" : "Kicked, but the ban was NOT saved");
}

// ---------- game data relay: players send to the server, the server passes it on ----------
const relays = new Map(); // peer id -> socket
const out = (ws, o) => {
  if (ws.readyState !== 1) return;
  if (o.s === "d" && ws.bufferedAmount > 256 * 1024) return; // slow connection: skip stale game data
  ws.send(JSON.stringify(o));
};
function unlink(ws, otherId) {
  if (!ws.links.delete(otherId)) return;
  const other = relays.get(otherId);
  if (other && other.links.delete(ws.peerId)) out(other, { s: "close", from: ws.peerId });
}
function closeRelay(id) {
  const ws = relays.get(id);
  if (!ws) return;
  [...ws.links].forEach((o) => unlink(ws, o));
  relays.delete(id);
  ws.close();
}

// The id must already belong to a logged-in PeerJS client, and the login must be the same account.
async function relayAuth(id, token) {
  for (let i = 0; i < 40; i++) { // the PeerJS login check may still be running
    const v = verified.get(id);
    if (v && (v.token === token || (await checkToken(token)) === v.uid)) return true;
    if (v) return false;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

const relayServer = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 });
relayServer.on("connection", (ws) => {
  ws.links = new Set();
  ws.peerId = null;
  ws.alive = true;
  let busy = false, count = 0, windowStart = Date.now();
  const authTimer = setTimeout(() => { if (!ws.peerId) ws.close(); }, 15000);
  ws.on("pong", () => { ws.alive = true; });
  ws.on("error", () => {});
  ws.on("message", async (buf) => {
    const now = Date.now();
    if (now - windowStart > 1000) { windowStart = now; count = 0; }
    if (++count > 300) return; // flood protection
    let m;
    try { m = JSON.parse(buf); } catch (e) { return; }
    if (!m || typeof m !== "object") return;

    if (!ws.peerId) {
      if (busy || m.s !== "auth" || typeof m.id !== "string" || typeof m.token !== "string") return;
      busy = true;
      if (!(await relayAuth(m.id, m.token)) || ws.readyState !== 1) return ws.close();
      closeRelay(m.id); // a reconnect replaces the old socket
      ws.peerId = m.id;
      relays.set(m.id, ws);
      if (process.env.RELAY_METRICS === "1") require('./monitor.cjs')(ws,verified.get(m.id));
      clearTimeout(authTimer);
      return out(ws, { s: "ready" });
    }

    if (m.s === "mod") {
      if (ws.moderating) return;
      ws.moderating = true;
      try { await moderate(ws, m); } catch (e) { console.log("moderation failed", e); }
      ws.moderating = false;
    } else if (m.s === "d" && Array.isArray(m.to)) {
      // "from" is set here, so nobody can pretend to be the host or another player
      new Set(m.to.slice(0, 16)).forEach((to) => {
        const other = ws.links.has(to) && relays.get(to);
        if (other) out(other, { s: "d", from: ws.peerId, d: m.d });
      });
    } else if (m.s === "open" && typeof m.to === "string" && m.to !== ws.peerId) {
      const other = relays.get(m.to);
      if (!other || ws.links.size >= 32) return out(ws, { s: "nopeer", id: m.to });
      ws.links.add(m.to);
      other.links.add(ws.peerId);
      out(other, { s: "conn", from: ws.peerId });
      out(ws, { s: "opened", from: m.to });
    } else if (m.s === "close" && typeof m.to === "string") {
      unlink(ws, m.to);
    }
  });
  ws.on("close", () => {
    clearTimeout(authTimer);
    if (ws.peerId && relays.get(ws.peerId) === ws) closeRelay(ws.peerId);
  });
});
// drop sockets that silently died (closed laptop, lost Wi-Fi)
setInterval(() => {
  relayServer.clients.forEach((ws) => {
    if (!ws.alive) return ws.terminate();
    ws.alive = false;
    ws.ping();
  });
}, 10000).unref();

const app = express();
app.set("trust proxy", true);
app.use((req, res, next) => { res.set("Access-Control-Allow-Origin", "*"); res.set("Cache-Control", "no-store"); next(); });
app.get("/", (req, res) => res.send("ok"));
app.get("/version", (req, res) => {
  const sha = process.env.RENDER_GIT_COMMIT;
  res.json({ commit: /^[a-f0-9]{40}$/i.test(sha) ? sha : null });
});

const httpServer = http.createServer(app);
let peerSocket = null;
const peerServer = ExpressPeerServer(httpServer, {
  path: "/",
  proxied: true,
  allow_discovery: false,
  corsOptions: { origin: true },
  // PeerJS would otherwise reject every other WebSocket path, so upgrades are routed by hand below.
  createWebSocketServer: (options) => {
    const wss = new WebSocketServer({ noServer: true });
    peerSocket = { wss, path: options.path };
    return wss;
  },
});
app.use("/peerjs", peerServer);

peerServer.on("connection", async (client) => {
  const id = client.getId();
  const token = client.getToken();

  const uid = await checkToken(token);
  if (!uid) return kick(client, "login required");

  const row = await getProfile(uid, token);
  if (!row) return kick(client, "could not verify account"); // lookup failed: fail closed
  const equip = equipOf(row);
  if (equip.banned) { markBanned(id); return kick(client, "banned"); }

  if (Date.now() < (kickedUntil.get(uid) || 0)) return kick(client, "kicked");

  client.uid = uid;
  verified.set(id, { client, uid, token, equip, name:row.username, at: Date.now() });

  // One connection per account: the newest one wins, the older one is dropped.
  // Lobby peers (ids that carry the lobby name) are exempt: when the host leaves, another player's
  // second peer takes over the lobby on the same account, and the two must not kick each other.
  if (!isLobbyPeer(id)) {
    const old = byUser.get(uid);
    if (old && old !== client) kick(old, "replaced");
    byUser.set(uid, client);
  }
});

peerServer.on("disconnect", (client) => {
  const id = client.getId();
  const v = verified.get(id);
  if (v && v.client === client) verified.delete(id);
  if (client.uid && byUser.get(client.uid) === client) byUser.delete(client.uid);
});

// "Who is this connection really, and what may they wear?"  The game asks this instead of trusting the other player.
app.get("/who/:id", async (req, res) => {
  const id = req.params.id;
  if (bannedPeers.has(id)) return res.json({ banned: true });
  const v = verified.get(id);
  if (!v) return res.status(404).json({});
  if (Date.now() - v.at > 10000) { // re-read at most every 10s, so role / stick / badge / ban changes show up quickly
    const row = await getProfile(v.uid, v.token);
    if (row) {
      v.equip = equipOf(row);
      v.at = Date.now();
      if (v.equip.banned) { markBanned(id); kick(v.client, "banned"); return res.json({ banned: true }); } // banned mid-session: out
    }
  }
  const e = v.equip;
  res.json({ uid: v.uid, role: e.role, roles: e.roles, stick: e.stick, badge: e.badge });
});

httpServer.on("upgrade", (req, socket, head) => {
  const path = req.url.split("?")[0];
  const wss = path === "/relay" ? relayServer : peerSocket && path === peerSocket.path ? peerSocket.wss : null;
  if (!wss) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

httpServer.listen(port, () => console.log("PeerServer running on port " + port));
