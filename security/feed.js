"use strict";
const {randomUUID,sign,verify,createPublicKey}=require("node:crypto");
const {readFileSync}=require("node:fs");
const host="peerserver-fr27.onrender.com";
const path="/monitor/v1/alerts";
const url="https://"+host+path;
const publicKey=createPublicKey(readFileSync(__dirname+"/monitor-public.pem"));
const message=(time,nonce)=>Buffer.from(["WebTag-v1","POST",url,time,nonce].join("\n"));
function authorization(key,time=Date.now()){
  const nonce=randomUUID();
  const sig=sign(null,message(time,nonce),key).toString("base64url");
  return "WebTag "+time+"."+nonce+"."+sig;
}

function verifier(key=publicKey,clock=Date.now){
  const seen=new Map();
  return header=>{
    const parts=/^WebTag (\d{13})\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{86})$/.exec(header||"");
    if(!parts)return false;
    const [,time,nonce,sig]=parts, now=clock();
    if(Math.abs(now-Number(time))>60000 || seen.has(nonce))return false;
    if(!verify(null,message(time,nonce),key,Buffer.from(sig,"base64url")))return false;
    for(const [id,until] of seen)if(until<now)seen.delete(id);
    if(seen.size>=128)return false;
    seen.set(nonce,Number(time)+60000);
    return true;
  };
}

function install(app,security,authorize=verifier(),activity=()=>undefined){
  app.post(path,(req,res)=>{
    res.set("Cache-Control","private, no-store");
    if(!authorize(req.get("Authorization")))return res.status(403).end();
    const {history,counts,blocked}=security.snapshot();
    const live=activity();
    res.json({version:1,history,counts,...(blocked?.length?{blocked}:{}),...(live ? {activity:live} : {})});
  });
}

async function collect(key){
  const response=await fetch(url,{method:"POST",redirect:"error",
    signal:AbortSignal.timeout(15000),headers:{Authorization:authorization(key)}});
  if(!response.ok)throw Error("Alert feed unavailable");
  const body=await response.json();
  if(body.version!==1 || !Array.isArray(body.history) || body.history.length>256 || !body.counts)
    throw Error("Unexpected alert feed");
  return body;
}
module.exports={host,install,authorization,verifier,collect,path};
