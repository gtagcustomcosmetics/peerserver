// Web Tag lobby server (PeerJS broker) that only lets signed-in accounts connect.
// Every player sends their Supabase login token when they connect. We check it with Supabase;
// no valid login (or a banned account) = the connection is closed, so they can't host or join ANY lobby.
const { PeerServer } = require('peer');

const SB_URL = process.env.SB_URL || 'https://pkuhosokggrecsanxjhz.supabase.co';
const SB_KEY = process.env.SB_KEY || 'sb_publishable_gfP1L_g9W7GEueqdv0eOag_Wufcbh9t'; // the public (publishable) key, same one the game uses

const peerServer = PeerServer({
  port: Number(process.env.PORT) || 9000,
  path: '/peerjs',
  proxied: true,          // we're behind Render's proxy
  allow_discovery: false, // nobody can list who is connected
  corsOptions: { origin: true }
});

const cache = new Map(); // token -> expiry time, so reconnects don't hammer Supabase
const OK_MS = 5 * 60 * 1000;

async function allowed(token) {
  if (!token || token === 'none' || token.length > 4000) return false;
  const hit = cache.get(token);
  if (hit && hit > Date.now()) return true;
  const headers = { apikey: SB_KEY, Authorization: 'Bearer ' + token };
  const r = await fetch(SB_URL + '/auth/v1/user', { headers });
  if (!r.ok) return false;                       // not a valid, unexpired login
  const user = await r.json();
  if (!user || !user.id) return false;
  try {                                           // banned accounts are refused too
    const pr = await fetch(SB_URL + '/rest/v1/profiles?select=role,roles&id=eq.' + encodeURIComponent(user.id), { headers });
    if (pr.ok) {
      const rows = await pr.json();
      const row = rows && rows[0];
      if (row && (row.role === 'banned' || (Array.isArray(row.roles) && row.roles.includes('banned')))) return false;
    }
  } catch (e) { /* if the ban check itself can't run, the login check above still stands */ }
  cache.set(token, Date.now() + OK_MS);
  return true;
}

peerServer.on('connection', async (client) => {
  let ok = false;
  try { ok = await allowed(client.getToken()); } catch (e) { ok = false; } // can't verify = refuse
  if (!ok) {
    try { client.getSocket() && client.getSocket().close(1008, 'login required'); } catch (e) {}
  }
});

setInterval(() => { const n = Date.now(); cache.forEach((t, k) => { if (t < n) cache.delete(k); }); }, 60000);
console.log('Web Tag peer server (login required) running');
