"use strict";
const fs=require("node:fs");
const http=require("node:http");
const {randomUUID}=require("node:crypto");
const {limits}=require("./events");
const {WebSocket}=require("ws");

function tracker(history=[],save=()=>{},clock=Date.now) {
  const checks={};
  function append(item) {
    if(history.some(h=>h.id===item.id))return;
    history.push(item);
    history.sort((a,b)=>a.at-b.at);
    if(history.length>1000)history.splice(0,history.length-1000);
    save(history);
  }
  function check(source,ok) {
    const last=checks[source];
    const failed=ok?0:(last?.failed||0)+1;
    const state=ok?"online":failed>=3?"unreachable":"retrying";
    checks[source]={at:clock(),failed,state};
    if(failed===3 || (ok && last?.state==="unreachable"))
      append({source,key:ok?"recovered":"unreachable",id:randomUUID(),at:clock()});
  }
  function ingest(snapshot,source="Docker") {
    for(const {key,id,at,origins} of snapshot.history) {
      if(Object.hasOwn(limits,key) && typeof id==="string" && /^[a-f0-9-]{36}$/.test(id)
        && Number.isSafeInteger(at) && at>clock()-86400000 && at<=clock()+10000)
        append({source,key,id,at,count:limits[key],...(key==="originDenied"?{origins:require("./denials").clean(origins,true)}:{})});
    }
  }
  return {checks,history,check,ingest};
}

async function read(url) {
  const r=await fetch(url,{signal:AbortSignal.timeout(10000),redirect:"error"});
  if(!r.ok)throw Error("HTTP");
  return r;
}
function ping(url) {
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket(url,{handshakeTimeout:8000,origin:require("./origins").production});
    const timer=setTimeout(()=>finish(false),10000);
    let done=false;
    function finish(ok){
      if(done)return;
      done=true;clearTimeout(timer);ws.terminate();
      ok?resolve():reject(Error("WebSocket"));
    }
    ws.on("error",()=>finish(false));
    ws.on("close",()=>finish(false));
    ws.on("open",()=>ws.ping("health"));
    ws.on("pong",buf=>{if(buf.toString()==="health")finish(true)});
  });
}

// Tailscale Serve supplies the login and replaces client-provided identity headers.
// Docker publishes this listener on loopback only.
function canView(headers,env=process.env){
  if(headers["x-webtag-roster"]!=="1")return false;
  if(["localhost:19001","127.0.0.1:19001"].includes(headers.host))return true;
  const login=headers["tailscale-user-login"];
  return headers.host===env.DASHBOARD_HOST && !!login &&
    (env.ROSTER_VIEWERS||"").split(",").includes(login);
}
function start() {
  let roster=null,localTiming=[];
  const file="/data/alerts.json";
  const state=tracker(fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):[],history=>{
    fs.writeFileSync(file+".tmp",JSON.stringify(history),{mode:0o600});
    fs.renameSync(file+".tmp",file);
  });
  const series="/data/players.json";
  let points=fs.existsSync(series)?JSON.parse(fs.readFileSync(series)):[];
  let local=null,production=null;
  function poll(name,interval,probe) {
    async function run(){
      let ok=false;
      try{await probe();ok=true}catch{}
      state.check(name,ok);
      setTimeout(run,ok?interval:Math.min(interval,30000));
    }
    run();
  }
  poll("Docker",10000,async()=>{
    const snapshot=await (await read("http://relay:9100/snapshot")).json();
    state.ingest(snapshot);
    const {counts,limits,players,started,movementMode,serverMatches}=snapshot;
    localTiming=snapshot.timing||[];
    local={counts,limits,players,started,movementMode,serverMatches,diagnostics:snapshot.diagnostics||{}};
  });
  poll("Local relay",30000,async()=>{await read("http://relay:9000/")});
  poll("Render",300000,async()=>{
    const v=await (await read("https://peerserver-fr27.onrender.com/version")).json();
    if(!v.commit || !v.serverMatches)throw Error("Missing match service");
    await ping("wss://peerserver-fr27.onrender.com/relay");
  });
  poll("Cloudflare",300000,async()=>{
    const html=await (await read("https://webtag.gtagcustomcosmetics.workers.dev/")).text();
    if(!html.includes("serverMatches") || !html.includes("signInWithPassword"))throw Error("Unexpected build");
  });
  if(process.env.RENDER_ALERTS==="1"){
    const {collect}=require("./feed");
    poll("Render alerts",10000,async()=>{
      const snapshot=await collect(fs.readFileSync("/data/render-monitor.pem"));
      const counts={};
      for(const key of Object.keys(limits)){
        const value=snapshot.counts[key] ?? (key==="originDenied" ? 0 : undefined);
        if(!Number.isSafeInteger(value) || value<0)throw Error("Invalid counter");
        counts[key]=value;
      }
      state.ingest(snapshot,"Render");
      roster=null;
      production={counts,limits,at:Date.now(),blocked:require("./denials").clean(snapshot.blocked)};
      const a=snapshot.activity;
      const count=n=>Number.isSafeInteger(n)&&n>=0;
      if(a && count(a.players) && count(a.peak) && count(a.measured) &&
        (a.latency===null||count(a.latency)) && Array.isArray(a.lobbies) &&
        a.lobbies.every(l=>count(l.players)&&typeof l.private==="boolean")){
        const {players,latency,measured}=a;
        const lobbies=a.lobbies.map(l=>({private:l.private,players:l.players}));
        if(Array.isArray(a.roster) && a.roster.length===players){
          roster=a.roster.map(r=>({username:require("./activity").displayName(r?.username),
            latency:count(r?.latency)?r.latency:null,
            ...Object.fromEntries(["jitter","worst","join","auth"].map(k=>[k,count(r?.[k])?r[k]:null]))}));
        }
        production.activity={players,latency,measured,lobbies};
        production.diagnostics=Object.fromEntries(Object.entries(a.diagnostics||{}).filter(([k,v])=>k.length<=64&&count(v)));
        const previous=JSON.stringify(points.at(-1));
        points=require("./trend").trend(points,a.peak);
        if(previous!==JSON.stringify(points.at(-1))){
          fs.writeFileSync(series+".tmp",JSON.stringify(points),{mode:0o600});
          fs.renameSync(series+".tmp",series);
        }
      }
    });
  }
  const pages={"/":"index.html","/app.js":"app.js","/style.css":"style.css"};
  http.createServer((req,res)=>{
    if(req.method!=="GET" || !["127.0.0.1:19001","localhost:19001",process.env.DASHBOARD_HOST || "localhost:19001"].includes(req.headers.host)
      || (req.url==="/status" && req.headers["sec-fetch-site"]==="cross-site"))return res.writeHead(403).end();
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Content-Security-Policy","default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    res.setHeader("X-Content-Type-Options","nosniff");
    if(req.url==="/status"){
      res.setHeader("Content-Type","application/json");
      const visible=canView(req.headers) && state.checks["Render alerts"]?.state==="online"
        && Date.now()-production?.at<35000;
      res.end(JSON.stringify({local,production,points,history:state.history,checks:state.checks,
        localTiming:canView(req.headers)&&state.checks.Docker?.state==="online"?localTiming:undefined,
        roster:visible?roster:undefined}));
    } else if(Object.hasOwn(pages,req.url)){
      res.setHeader("Content-Type",req.url==="/"?"text/html; charset=utf-8":req.url==="/app.js"?"text/javascript":"text/css");
      res.end(fs.readFileSync(__dirname+"/"+pages[req.url]));
    } else res.writeHead(404).end();
  }).listen(9101);
}
if(require.main===module)start();
module.exports={tracker,canView};
