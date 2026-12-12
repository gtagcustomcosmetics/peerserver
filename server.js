const { PeerServer } = require("peer");

const port = process.env.PORT || 9000;

PeerServer({
  port: port,
  path: "/peerjs",
  proxied: true,
  allow_discovery: false,
  corsOptions: { origin: true }
});

console.log("PeerServer running on port " + port);
