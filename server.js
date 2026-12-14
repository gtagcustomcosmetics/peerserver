const { PeerServer } = require("peer");

const port = process.env.PORT || 9000;

// Public values (same ones the game uses). Can be overridden with Render environment variables.
const SB_URL = process.env.SUPABASE_URL || "https://pkuhosokggrecsanxjhz.supabase.co";
const SB_KEY = process.env.SUPABASE_KEY || "sb_publishable_gfP1L_g9W7GEueqdv0eOag_Wufcbh9t";

const byUser = new Map(); // Supabase user id -> the one live client for that account

// Ask Supabase whether this login token is real. Returns the user id, or null.
async function checkToken(token) {
  if (!token || token === "none") return null;
  try {
    const r = await fetch(SB_URL + "/auth/v1/user", {
      headers: { apikey: SB_KEY, Authorization: "Bearer " + token }
    });
    if (!r.ok) return null;
    const u = await r.json();
    return u && u.id ? u.id : null;
  } catch (e) {
    return null; // can't verify = no entry
  }
}

// Banned accounts can't connect. If the lookup fails, we deny too (fail closed),
// so a banned user can't get in by making the check error out.
async function isBanned(uid, token) {
  try {
    const r = await fetch(
      SB_URL + "/rest/v1/profiles?id=eq." + encodeURIComponent(uid) + "&select=role,roles",
      { headers: { apikey: SB_KEY, Authorization: "Bearer " + token } }
    );
    if (!r.ok) return true; // lookup failed -> treat as banned
    const rows = await r.json();
    const d = rows && rows[0];
    if (!d) return false; // no profile row yet (brand new account) -> allowed
    return d.role === "banned" || (Array.isArray(d.roles) && d.roles.includes("banned"));
  } catch (e) {
    return true; // error -> treat as banned
  }
}

// Tell the client why, then close its connection.
function kick(client, msg) {
  try { client.send({ type: "ERROR", payload: { msg } }); } catch (e) {}
  try { client.getSocket().close(); } catch (e) {}
}

const server = PeerServer({
  port: port,
  path: "/peerjs",
  proxied: true,
  allow_discovery: false,
  corsOptions: { origin: true }
});

server.on("connection", async (client) => {
  const token = client.getToken();

  const uid = await checkToken(token);
  if (!uid) return kick(client, "login required");

  if (await isBanned(uid, token)) return kick(client, "banned");

  client.uid = uid;

  // One connection per account: the newest one wins, the older one is dropped.
  const old = byUser.get(uid);
  if (old && old !== client) kick(old, "replaced");
  byUser.set(uid, client);
});

server.on("disconnect", (client) => {
  if (client.uid && byUser.get(client.uid) === client) byUser.delete(client.uid);
});

console.log("PeerServer running on port " + port);
