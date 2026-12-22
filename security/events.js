"use strict";
const { randomUUID } = require("node:crypto");

// Fixed event names only. Never persist request parameters or player identifiers.
const limits = Object.freeze({
  monitorStarted: 1, originDenied: 10, loginRejected: 10, bannedJoin: 3, relayRejected: 10, accountCheckFailed: 3,
  moderationDenied: 3, moderationFailed: 1, floodDisconnect: 1,
  packetLimited: 20, invalidPacket: 20, matchOverride: 5,
  movementFlag: 6, reportFiled: 3, playerKicked: 1, playerBanned: 1
});

function events(clock=Date.now, emit=alert=>console.log("SECURITY",JSON.stringify(alert))) {
  const history=[];
  const counters=Object.fromEntries(Object.keys(limits).map(key=>[key,{total:0,recent:[],until:0}]));
  const blocked=require("./denials").denials();
  function record(key,origin,kind) {
    if (!Object.hasOwn(limits,key)) return;
    const bucket=counters[key],now=clock();
    if(key==="originDenied")blocked.record(origin,kind,now);
    bucket.total++;
    bucket.recent.push(now);
    if(bucket.recent.length>limits[key]) bucket.recent.shift();
    if(bucket.recent.length<limits[key] || now-bucket.recent[0]>=60000 || now<bucket.until) return;
    bucket.until=now+300000;
    const alert={id:randomUUID(),at:now,key,count:limits[key]};
    if(key==="originDenied")alert.origins=blocked.summary();
    history.push(alert);
    if(history.length>256)history.shift();
    emit(alert);
  }
  function snapshot(){
    const counts=Object.fromEntries(Object.entries(counters).map(([key,value])=>[key,value.total]));
    return {counts,limits,history,blocked:blocked.list(clock())};
  }
  return {record,snapshot};
}
module.exports={events,limits};
