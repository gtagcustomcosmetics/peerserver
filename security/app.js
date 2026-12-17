const labels={originDenied:"Game origin denied",monitorStarted:"Alert collector started",loginRejected:"Login rejected",bannedJoin:"Banned account join",relayRejected:"Relay login rejected",accountCheckFailed:"Account check failed",moderationDenied:"Moderation denied",moderationFailed:"Moderation error",floodDisconnect:"Flood disconnect",packetLimited:"Packet limit",invalidPacket:"Invalid packet",matchOverride:"Client match state ignored",movementFlag:"Movement flag",reportFiled:"Player report",playerKicked:"Player kicked",playerBanned:"Player banned",unreachable:"Health check failed",recovered:"Recovered"};
const el=id=>document.getElementById(id);
function tag(type,text,css=""){const n=document.createElement(type);n.textContent=text;n.className=css;return n}
function row(...cells){const n=tag("div","","row");n.append(...cells);return n}
async function refresh(){
 try{
 const {checks,history,local,production}=await (await fetch("/status",{signal:AbortSignal.timeout(4000)})).json();
 el("stamp").textContent="Updated "+new Date().toLocaleTimeString();
 el("stamp").className="";
 el("checks").replaceChildren(...Object.keys(checks).sort().map(k=>{
   const c=checks[k], n=tag("div",k);
   n.append(tag("strong",c?.state||"checking",c?.state==="online"?"ok":"warn"),tag("small",c?new Date(c.at).toLocaleTimeString():"—"));
   return n;
 }));
 el("summary").textContent="Service availability and security events";
 el("history").replaceChildren(...(history.length?history.slice(-100).reverse().map(h=>row(tag("span",h.source+" · "+labels[h.key]+(h.count>1?" (≥"+h.count+")":""),["recovered","monitorStarted"].includes(h.key)?"ok":"warn"),tag("time",new Date(h.at).toLocaleString()))):[tag("span","No alerts recorded","ok")]));
 if(production){
   el("production").hidden=false;
   el("feed").textContent="Authenticated feed · Last received "+new Date(production.at).toLocaleTimeString();
   el("remote").replaceChildren(...Object.entries(production.counts).map(([k,v])=>row(tag("span",labels[k]),tag("small",v+" total · alert at "+production.limits[k]))));
 }
 if(local){
   el("session").textContent=local.players+" connected · Movement "+local.movementMode+" · Counts since "+new Date(local.started).toLocaleString();
   el("counters").replaceChildren(...Object.entries(local.counts).map(([k,v])=>row(tag("span",labels[k]),tag("small",v+" total · alert at "+local.limits[k]))));
 }
 }catch{el("stamp").textContent="Offline · stale data";el("stamp").className="warn"}
}
refresh();setInterval(refresh,10000);
