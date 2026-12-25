const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const WS = require("ws");
const { packet } = require("./policy");

test("message policy preserves valid poses and limits rate, scope and size", () => {
  const ws = { rates:{}, account:{uid:"test",equip:{stick:0,badge:0}} };
  const send = d => packet(ws,d,false,"test",1);
  const pose = {t:"s",p:[0,1,2],h:[0,0,0,0,0,0],s:1,r:0,hr:0,hp:0};
  assert.deepEqual(send(pose),pose);
  assert.equal(send({...pose,p:[0,NaN,1]}),null);
  assert.equal(send({...pose,s:2}),null);
  for(let i=0;i<30;i++) send(pose);
  assert.equal(send(pose),null);
  for(const t of ["host","mesh","peers","full","g","unknown"]) assert.equal(send({t}),null);
  assert.equal(send({t:"chat",m:"a".repeat(61)}),null);
  assert.equal(send({t:"chat",m:"hello"}).m,"hello");
  assert.equal(send({t:"chat",m:"again"}),null);
});

test("local PeerJS and relay lifecycle with mock accounts", {timeout:50000}, async t => {
  const accounts = { snow:"player", ski:"player", alpha:"owner", beta:"player", gamma:"mod", blocked:"player", offline:"player" };
  const auth = http.createServer((req,res)=>{
    const token = req.headers.authorization.slice(7);
    const id = token === "renewed" ? "beta" : token;
    const reply = x => res.end(JSON.stringify(x));
    if(!Object.hasOwn(accounts,id)){ res.statusCode=401; return reply({}); }
    if(req.url.startsWith("/auth/")) return reply({id});
    if(req.url.includes("/bans")){
      if(id==="offline") res.statusCode=503;
      return reply(id==="blocked"?[{user_id:id}]:[]);
    }
    reply([{role:accounts[id],stick:2,badge:1}]);
  }).listen(0,"127.0.0.1");
  await once(auth,"listening");
  const child = spawn(process.execPath,["-e",`
    const wall=Date.now;
    process.once("message",offset=>{Date.now=()=>wall()+offset;process.send("shifted")});
    require("./server.js");
  `],{env:{...process.env,
    MOVEMENT_MODE:"enforce", PORT:"18999", LOBBY_PREFIX:"web_tag-server1", SUPABASE_KEY:"test",
    SUPABASE_URL:"http://127.0.0.1:"+auth.address().port},stdio:["ignore","pipe","inherit","ipc"]});
  const sockets=[];
  t.after(()=>{for(const s of sockets)s.terminate();child.kill();auth.close();auth.closeAllConnections()});
  await once(child.stdout,"data");
  const version=await (await fetch("http://127.0.0.1:18999/version")).json();
  assert.equal(version.serverMatches,true);
  assert.equal(version.movementMode,"enforce");
  const origin=require("./security/origins").production;
  const api="http://127.0.0.1:18999";
  for(const path of ["/peerjs/peerjs/id","/who/test"]){
    for(const headers of [{},{origin:"null"},{origin:"https://other.example"}]){
      const denied=await fetch(api+path,{headers});
      assert.equal(denied.status,403);
      assert.equal(denied.headers.has("access-control-allow-origin"),false);
    }
    const preflight=await fetch(api+path,{method:"OPTIONS",headers:{origin}});
    assert.equal(preflight.status,204);
    assert.equal(preflight.headers.get("access-control-allow-origin"),origin);
  }
  const idResponse=await fetch(api+"/peerjs/peerjs/id",{headers:{origin}});
  assert.equal(idResponse.status,200);
  assert.equal(idResponse.headers.get("access-control-allow-origin"),origin);
  for(const path of ["/relay","/peerjs/peerjs"]){
    for(const options of [{},{origin:"https://other.example"},{origin:"null"}]){
      const ws=new WS("ws://127.0.0.1:18999"+path,options);
      await assert.rejects(once(ws,"open"),/403/);
    }
  }
  const connect = async path=>{
    const socket=new WS("ws://127.0.0.1:18999"+path,{origin});
    sockets.push(socket);
    socket.queue=[];
    socket.states=[];
    socket.on("message",b=>{
      const msg=JSON.parse(b);
      if(msg.s==="probe"){socket.probes=(socket.probes||0)+1;socket.sendJSON({s:"echo",key:msg.key});return}
      (msg.s==="match"?socket.states:socket.queue).push(msg);
    });
    socket.sendJSON=x=>socket.send(JSON.stringify(x));
    socket.next=async()=>{
      for(let i=0;i<250 && !socket.queue.length;i++)await delay(10);
      assert.ok(socket.queue.length,"expected message on "+path.split("?")[0]);
      return socket.queue.shift();
    };
    await once(socket,"open");
    return socket;
  };
  const peer=(id,token)=>connect("/peerjs/peerjs?key=peerjs&id="+id+"&token="+token);
  const join=async(id,token,map="F")=>{
    const broker=await peer(id,token);
    const relay=await connect("/relay");
    relay.sendJSON({s:"auth",id,token,map,probes:true});
    const ready=await relay.next();
    assert.equal(ready.s,"ready");
    assert.equal(ready.matches,true);
    return {broker,relay,code:ready.code};
  };
  for(const token of ["invalid","blocked","offline"]){
    const rejected=await peer(token,token);
    await once(rejected,"close",{signal:AbortSignal.timeout(3000)});
    const status=await fetch("http://127.0.0.1:18999/who/"+token,{headers:{origin}});
    if(token==="blocked")assert.deepEqual(await status.json(),{banned:true});
    else assert.equal(status.status,404);
  }
  const room="web_tag-server1-r";
  const {relay:host,code:forestCode}=await join(room,"alpha");
  const {relay:guest,broker}=await join("guest","beta");
  const other=await join(room+"-pub-2","gamma");
  const mountain=await join(room+"-m","snow","M");
  assert.match(forestCode,/^F[0-9][A-Z][0-9]$/);
  assert.match(mountain.code,/^M[0-9][A-Z][0-9]$/);
  assert.notEqual(other.code,forestCode);
  for(const [code,slot] of [[mountain.code,1],[forestCode,1],[other.code,2],["TEST",null]]){
    const response=await fetch(api+"/who/lobby/"+code,{headers:{origin}});
    assert.deepEqual(await response.json(),{slot});
  }
  const skier=await join("skier","ski","M");
  guest.sendJSON({s:"open",to:room+"-m"});
  assert.equal((await guest.next()).s,"nopeer");
  skier.relay.sendJSON({s:"open",to:room});
  assert.equal((await skier.relay.next()).s,"nopeer");
  skier.relay.sendJSON({s:"open",to:room+"-m"});
  assert.equal((await skier.relay.next()).code,mountain.code);
  assert.equal((await mountain.relay.next()).s,"conn");
  guest.sendJSON({s:"open",to:room});
  assert.equal((await guest.next()).code,forestCode);
  assert.equal((await host.next()).s,"conn");
  guest.sendJSON({s:"open",to:room+"-pub-2"});
  assert.equal((await guest.next()).s,"nopeer");
  guest.sendJSON({s:"d",to:[room],d:{t:"host"}});
  guest.sendJSON({s:"d",to:[room],d:{t:"hi",name:"Test",id:room,stick:2,badge:1,spaz:1}});
  const hi=(await host.next()).d;
  assert.equal(hi.spaz,0);assert.equal(hi.id,"guest");assert.equal(hi.stick,0);assert.equal(hi.badge,0);
  const sendOwner=d=>host.sendJSON({s:"d",to:["guest"],d});
  sendOwner({t:"hi",name:"Test",spaz:1});
  assert.equal((await guest.next()).d.spaz,1);
  for(const flag of [1,0]){
    sendOwner({t:"c",spaz:flag});
    assert.equal((await guest.next()).d.spaz,flag);
    sendOwner({t:"s",p:[4,2,0],h:[4,2,0,4,2,0],s:1,r:0,hp:0,hr:0,sp:flag});
    assert.equal((await guest.next()).d.sp,flag);
  }
  // Only accepted body poses should reach the host, in order.
  const pose = x => guest.sendJSON({s:"d",to:[room],d:{
    t:"s",p:[x,2,0],h:[x,2,0,x,2,0],s:1,r:0,hp:0,hr:0
  }});
  pose(4); pose(60); pose(4.1);
  assert.equal((await host.next()).d.p[0],4);
  assert.equal((await host.next()).d.p[0],4.1);
  host.sendJSON({s:"d",to:["guest"],d:{t:"c"}});
  assert.equal((await guest.next()).d.badge,1);
  // Simulate a VM clock correction after the pose limiter is already active.
  const shifted=once(child,"message",{signal:AbortSignal.timeout(2000)});
  child.send(-19000);
  await shifted;
  for(let i=0;i<12;i++){
    await delay(36);
    pose(4.1);
    assert.equal((await host.next()).d.p[0],4.1);
  }
  // Guest requests and legacy peer-authored state must have no effect.
  guest.sendJSON({s:"mode",mode:"tag"});
  host.sendJSON({s:"d",to:["guest"],d:{t:"g",mode:"tag",phase:"over",
    tagged:["guest"],frozen:[],eliminated:[],winner:room}});
  await delay(100);
  assert.equal(guest.states.at(-1).mode,"free");
  assert.equal(guest.queue.length,0);
  host.sendJSON({s:"mode",mode:"tag"});
  await delay(100);
  const initial=host.states.at(-1);
  assert.equal(initial.phase,"play");
  assert.equal(initial.mode,"tag");
  assert.deepEqual(guest.states.at(-1),initial);
  await delay(5050);
  pose(4.2);
  host.sendJSON({s:"d",to:["guest"],d:{t:"s",p:[4,2,0],h:[4,2,0,4,2,0],s:1,r:0,hp:0,hr:0}});
  assert.equal((await host.next()).d.t,"s");
  assert.equal((await guest.next()).d.t,"s");
  await delay(150);
  assert.ok(host.probes>=2 && guest.probes>=2);
  const transfer=host.states.at(-1);
  assert.equal(transfer.ev,"tag");
  assert.notDeepEqual(transfer.tagged,initial.tagged);
  assert.deepEqual(transfer,guest.states.at(-1));
  assert.equal(transfer.scores.reduce((total,row)=>total+row[1],0),1);
  guest.sendJSON({s:"mod",act:"kick",target:room});
  assert.equal((await guest.next()).s,"modres");
  guest.sendJSON({s:"refresh",token:"renewed"});
  await delay(100);
  const fresh=await connect("/relay");
  fresh.sendJSON({s:"auth",id:"guest",token:"renewed"});
  assert.equal((await fresh.next()).s,"ready");
  const closed=once(fresh,"close",{signal:AbortSignal.timeout(3000)});
  broker.close();await closed;
  const again=await join("returned","renewed");
  again.relay.sendJSON({s:"open",to:room});
  assert.equal((await again.relay.next()).s,"opened");
  host.sendJSON({s:"mod",act:"kick",target:"returned"});
  const notice=await again.relay.next();
  assert.equal(notice.s,"lobbyRemoved");
  const returned=await join("immediate-rejoin","renewed");
  returned.relay.sendJSON({s:"open",to:room});
  assert.equal((await returned.relay.next()).s,"opened");

  assert.equal(other.relay.readyState,WS.OPEN);
  // Force a ban in the mock account store without asking /who to refresh.
  accounts.gamma = "banned";
  const gone = once(other.relay,"close",{signal:AbortSignal.timeout(40000)});
  const heartbeat = setInterval(()=>other.broker.sendJSON({type:"HEARTBEAT"}),2000);
  t.after(()=>clearInterval(heartbeat));
  await gone;
  assert.ok(other.relay.queue.some(m=>m.s==="kicked" && m.msg==="banned"));
});

test("30 Hz pose stream tolerates jitter but not sustained excess",()=>{
 const ws={rates:{},account:{uid:"test",equip:{}}};
 const pose={t:"s",p:[0,1,2],h:[0,0,0,0,0,0],s:1,r:0,hr:0,hp:0};
 const send=t=>packet(ws,pose,false,"test",t);
 for(let i=0;i<300;i++)assert.ok(send(Math.round(i*1000/30)+[0,14,3,10][i%4]));
 assert.ok(Array.from({length:30},()=>send(10000)).filter(Boolean).length<=6);
 assert.equal(send(10001),null);
 assert.ok(send(10035));
});
