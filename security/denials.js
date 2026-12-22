"use strict";
const {isIP}=require("node:net");
// Origin is an untrusted claim. Do not accept paths, credentials, IPs or request URLs.
function site(raw){
  if(raw===undefined)return "missing";
  if(raw==="null")return "opaque";
  if(typeof raw!=="string"||raw.length>270||!/^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?$/i.test(raw))return "invalid";
  let host;
  try{host=new URL(raw).hostname.replace(/\.$/,"")}catch{return "invalid"}
  if(isIP(host)||host.startsWith("["))return "ip-literal";
  if(!host.includes(".")||host.endsWith(".local"))return "local";
  if(host.length>96||!host.split(".").every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)))return "invalid";
  return host;
}
const kinds=["HTTP","PeerJS","Relay"];
function denials(){
  const recent=new Map(),window=[];
  function record(origin,kind,at){
    if(!kinds.includes(kind))kind="HTTP";
    const host=site(origin),key=kind+" "+host;
    let row=recent.get(key);
    if(!row||row.at<=at-3600000)row={host,kind,count:0};
    row.at=at;row.count++;
    recent.delete(key);recent.set(key,row);
    if(recent.size>64)recent.delete(recent.keys().next().value);
    window.push({host,kind});if(window.length>10)window.shift();
  }
  function summary(){
    const groups=new Map();
    for(const {host,kind} of window){
      const k=kind+" "+host;
      if(!groups.has(k))groups.set(k,{host,kind,count:0});
      groups.get(k).count++;
    }
    return [...groups.values()].sort((a,b)=>b.count-a.count).slice(0,3);
  }
  return {record,summary,list:now=>[...recent.values()].filter(r=>r.at>now-3600000).reverse().map(r=>({...r}))};
}
function clean(rows,history=false){
  if(!Array.isArray(rows))return [];
  return rows.slice(0,history?3:64).flatMap(r=>{
    if(!r||typeof r.host!=="string"||!kinds.includes(r.kind)||!Number.isSafeInteger(r.count)||r.count<1)return [];
    if(!["missing","invalid","opaque","local","ip-literal"].includes(r.host)&&site("https://"+r.host)!==r.host)return [];
    if(!history&&!Number.isSafeInteger(r.at))return [];
    return [{host:r.host,kind:r.kind,count:r.count,...(history?{}:{at:r.at})}];
  });
}
module.exports={site,denials,clean};
