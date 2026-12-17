const fs = require("node:fs");
const express=require('express'), app=express();
const html=fs.readFileSync('/game/index.html','utf8');
const tunneled=html.replace("host:'peerserver-fr27.onrender.com'","host:location.hostname");
const local=html.replace("host:'peerserver-fr27.onrender.com',port:443","host:'127.0.0.1',port:19000").replace('secure:true','secure:false').replace("'wss://'+PEEROPTS.host","'ws://127.0.0.1:19000'").replace("'https://'+PEEROPTS.host","'http://127.0.0.1:19000'");
app.get(['/','/index.html'],(req,res)=>req.query.server==='render'?res.redirect('https://webtag.gtagcustomcosmetics.workers.dev/'):res.send(req.get('X-Game-Tunnel')==='yes'?tunneled:local));
app.use(express.static('/game',{dotfiles:'deny'}));
app.listen(8080);
