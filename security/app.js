const labels={originDenied:"Game origin denied",monitorStarted:"Alert collector started",loginRejected:"Login rejected",bannedJoin:"Banned account join",relayRejected:"Relay login rejected",accountCheckFailed:"Account check failed",moderationDenied:"Moderation denied",moderationFailed:"Moderation error",floodDisconnect:"Flood disconnect",packetLimited:"Packet limit",invalidPacket:"Invalid packet",matchOverride:"Client match state ignored",movementFlag:"Movement flag",reportFiled:"Player report",playerKicked:"Player kicked",playerBanned:"Player banned",unreachable:"Health check failed",recovered:"Recovered"};
const el=id=>document.getElementById(id);
function tag(type,text,css=""){const n=document.createElement(type);n.textContent=text;n.className=css;return n}
function row(...cells){const n=tag("div","","row");n.append(...cells);return n}
async function refresh(){
 try{
 const {checks,history,local,production,points,roster,localTiming}=await (await fetch("/status",{headers:{"X-WebTag-Roster":"1"},signal:AbortSignal.timeout(4000)})).json();
 el("stamp").textContent="Updated "+new Date().toLocaleTimeString();
 el("stamp").className="";
 el("checks").replaceChildren(...Object.keys(checks).sort().map(k=>{
   const c=checks[k], n=tag("div",k);
   n.append(tag("strong",c?.state||"checking",c?.state==="online"?"ok":"warn"),tag("small",c?new Date(c.at).toLocaleTimeString():"—"));
   return n;
 }));
 renderTrial(local,localTiming,checks.Docker?.state==="online");
 renderActivity(production,points||[],checks["Render alerts"]?.state==="online",roster);
 el("summary").textContent="Service availability and security events";
 const blocked=production?.blocked||[];
 el("blocked").replaceChildren(...(blocked.length?blocked.map(b=>row(tag("span",b.host+" · "+b.kind+" × "+b.count,"warn"),tag("time",new Date(b.at).toLocaleString()))):[tag("span",production?"No recent source details":"Waiting for Render")]));
 el("history").replaceChildren(...(history.length?history.slice(-100).reverse().map(h=>row(tag("span",h.source+" · "+labels[h.key]+(h.origins?.length?" · "+h.origins.map(o=>o.host+" "+o.kind+" × "+o.count).join(", "):"")+(h.count>1?" (≥"+h.count+")":""),["recovered","monitorStarted"].includes(h.key)?"ok":"warn"),tag("time",new Date(h.at).toLocaleString()))):[tag("span","No alerts recorded","ok")]));
 if(production){
   el("production").hidden=false;
   el("feed").textContent="Authenticated feed · Last received "+new Date(production.at).toLocaleTimeString();
   el("remote").replaceChildren(...Object.entries(production.counts).map(([k,v])=>row(tag("span",labels[k]),tag("small",v+" total · alert at "+production.limits[k]))));
 }
 if(local){
   el("session").textContent=local.players+" connected · Movement "+local.movementMode+" · Counts since "+new Date(local.started).toLocaleString();
   el("counters").replaceChildren(...Object.entries(local.counts).map(([k,v])=>row(tag("span",labels[k]),tag("small",v+" total · alert at "+local.limits[k]))));
 }
 }catch{renderTrial(null,null,false);clearRoster();el("fresh").textContent="Offline · showing last known values";el("stamp").textContent="Offline · stale data";el("stamp").className="warn"}
}
refresh();setInterval(refresh,10000);

function clearRoster(){
 el("rosterPanel").hidden=true;
 el("roster").replaceChildren();
}
window.addEventListener("pagehide",clearRoster);
function renderActivity(feed,points,online,roster){
 const end=Math.floor(Date.now()/60000)*60000, start=end-1439*60000;
 const series=points.filter(([t])=>t>=start&&t<=end);
 const peak=series.length?Math.max(...series.map(p=>p[1])):null;
 const live=online && Date.now()-feed?.at<35000 ? feed?.activity : null;
 el("fresh").textContent=live?"Render · Sampled "+new Date(feed.at).toLocaleTimeString()+" · Updates every 10 seconds":"Live metrics unavailable";
 el("fresh").className=live?"":"warn";
 const stats=[["Online now",live?.players],["Active lobbies",live?.lobbies.length],
  ["Average RTT",live?.latency>0?live.latency+" ms":null],["24h peak",peak]];
 el("stats").replaceChildren(...stats.map(([label,value],i)=>{
   const card=tag("div",label);
   card.append(tag("strong",value??"—",i===0?"ok":""));
   if(i===2)card.title="Round-trip latency averaged across "+(live?.measured??0)+" players with recent game replies";
   return card;
 }));
 clearRoster();
 if(live && Array.isArray(roster)){
   el("rosterPanel").hidden=false;
   el("roster").replaceChildren(...(roster.length?roster.sort((a,b)=>a.username.localeCompare(b.username)).map(p=>
     timingCard(p,p.latency===null?"Measuring…":p.latency===0?"Unavailable":p.latency+" ms")
   ):[tag("span","No players online")]));
 }
 const packets=Object.entries(live&&feed.diagnostics||{});
 el("productionPackets").replaceChildren(...(packets.length?packets.map(([k,v])=>row(tag("span",k),tag("strong",v))):[tag("span",live?"No packet samples yet":"Waiting for live data")]));
 const rooms=live?.lobbies||[];
 el("rooms").replaceChildren(...(rooms.length?rooms.map((r,i)=>row(
   tag("span",(r.private?"Private":"Public")+" lobby "+(i+1)),
   tag("strong",r.players+(r.players===1?" player":" players"))
 )):[tag("span",live?"No active lobbies":"Waiting for live data")]));
 const canvas=el("plot"), w=canvas.clientWidth, h=canvas.clientHeight;
 const scale=window.devicePixelRatio||1;
 canvas.width=w*scale;canvas.height=h*scale;
 const ctx=canvas.getContext("2d");
 ctx.scale(scale,scale);
 const max=Math.max(2,Math.ceil(peak/2)*2);
 for(const n of [0,max/2,max]){
   const y=h-10-n/max*(h-20);
   ctx.fillStyle="#a2b7c4";ctx.font="12px system-ui";ctx.fillText(n,0,y+4);
   ctx.fillStyle="#304650";ctx.fillRect(32,y,w-32,1);
 }
 const step=(w-36)/1440;
 ctx.fillStyle="#90eed1";
 for(const [t,n] of series){
   const x=32+(t-start)/60000*step, height=n/max*(h-20);
   ctx.fillRect(x,h-10-height,Math.max(2,step),height+3);
 }
 el("axis").replaceChildren(...[24,18,12,6,0].map(n=>tag("small",n?n+"h ago":"Now")));
 el("coverage").textContent=series.length.toLocaleString()+" of 1,440 minutes recorded · Each minute shows its peak. Gaps indicate missing data.";
 canvas.setAttribute("aria-label",el("coverage").textContent+" Peak players "+(peak??"unknown"));
}

function timingCard(p,label){
 const ms=n=>n==null?"—":n+" ms";
   const card=tag("div","","trialPlayer");
   card.append(tag("bdi",p.username),tag("strong",label,"ok"),
     tag("span","Jitter "+ms(p.jitter)),tag("span","Peak "+ms(p.worst)),
     tag("span","Join "+ms(p.join)),tag("span","Auth "+ms(p.auth)));
   return card;
}
function renderTrial(local,players,online){
 const ms=n=>n==null?"—":n+" ms";
 el("trialInfo").textContent=online&&local?
   local.players+" connected · Game round trip every 3s · Jitter and peak over the last 20 replies · Join includes verification":
   "Waiting for the Docker relay…";
 el("trialPlayers").replaceChildren(...(online&&players?.length?players.map(p=>{
   return timingCard(p,"RTT "+ms(p.rtt));
 }):[]));
 const entries=Object.entries(online&&local?.diagnostics||{});
 el("diagnostics").replaceChildren(...(entries.length?entries.map(([k,v])=>row(tag("span",k),tag("strong",v))):[tag("span","No packet samples yet")]));
}
