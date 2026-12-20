"use strict";
const {randomBytes}=require("node:crypto");

// Measure the existing heartbeat. Ignore unsolicited and delayed replies.
function ping(ws) {
  ws.probe=randomBytes(8);
  ws.sentAt=performance.now();
  ws.ping(ws.probe);
}
function pong(ws,data) {
  if(!ws.probe || !ws.probe.equals(data)) return;
  ws.probe=null;
  ws.rtt=performance.now()-ws.sentAt;
  ws.measured=performance.now();
}
function activity(relays,current,details=false) {
  const users=new Map(),rooms=new Map();
  const now=performance.now();
  for(const ws of relays.values()){
    if(ws.readyState!==1 || !current(ws)) continue;
    const id=ws.account.uid;
    const last=users.get(id);
    if(!last || (ws.measured||0)>(last.measured||0)) users.set(id,ws);
    if(!ws.room) continue;
    if(!rooms.has(ws.room)) rooms.set(ws.room,new Set());
    rooms.get(ws.room).add(id);
  }
  const samples=[...users.values()].filter(ws=>now-ws.measured<9000);
  return {
    players:users.size,
    roster:[...users.values()].map(ws=>({
      username:displayName(ws.account.name),
      ...(details?require("./performance").stats(ws,now):{}),
      latency:now-ws.measured<9000?Math.round(ws.rtt):null
    })),
    lobbies:[...rooms].map(([room,ids])=>({private:room.includes("-room-"),players:ids.size})),
    latency:samples.length?Math.round(samples.reduce((n,s)=>n+s.rtt,0)/samples.length):null,
    measured:samples.length
  };
}
function displayName(value){
  if(typeof value!=="string" || value.includes("@"))return "Unnamed player";
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,"").trim().slice(0,32)||"Unnamed player";
}
module.exports={activity,ping,pong,displayName};
