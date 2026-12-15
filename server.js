const express = require("express");
const http = require("http");
const { ExpressPeerServer } = require("peer");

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
  const base = SB_URL + "/rest/v1/profiles?id=eq." + encodeURIComponent(uid) + "&select=";
  try {
    let r = await fetch(base + "role,roles,stick,badge", { headers: sbHeaders(token) });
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
  try { client.send({ type: "ERROR", payload: { msg } }); } catch (e) {}
  try { client.getSocket().close(); } catch (e) {}
}

const app = express();
app.set("trust proxy", true);
app.use((req, res, next) => { res.set("Access-Control-Allow-Origin", "*"); res.set("Cache-Control", "no-store"); next(); });
app.get("/", (req, res) => res.send("ok"));

const httpServer = http.createServer(app);
const peerServer = ExpressPeerServer(httpServer, {
  path: "/",
  proxied: true,
  allow_discovery: false,
  corsOptions: { origin: true },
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

  client.uid = uid;
  verified.set(id, { client, uid, token, equip, at: Date.now() });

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

httpServer.listen(port, () => console.log("PeerServer running on port " + port));
