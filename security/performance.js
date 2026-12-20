"use strict";
const {randomUUID}=require("node:crypto");
const reasons=Object.create(null);
function count(reason){ reasons[reason]=(reasons[reason]||0)+1; }
function challenge(ws,send,now=performance.now()){
  if(ws.readyState!==1)return;
  if(ws.challenge) count("No game reply within 3s");
  ws.challenge=randomUUID();
  ws.probeAt=now;
  send(ws,{s:"probe",key:ws.challenge});
}
function echo(ws,key,now=performance.now()){
  if(!ws.challenge||key!==ws.challenge)return false;
  ws.challenge=null;
  const elapsed=now-ws.probeAt;
  if(elapsed<0||elapsed>3000)return false;
  ws.rtt=elapsed;
  ws.measured=now;
  const recent=ws.recent??=[];
  recent.push(Math.round(elapsed));
  if(recent.length>20)recent.shift();
  return true;
}
function stats(ws,now=performance.now()){
  const samples=ws.recent||[];
  let sum=0;
  for(let i=1;i<samples.length;i++)sum+=Math.abs(samples[i]-samples[i-1]);
  return {rtt:now-ws.measured<9000?Math.round(ws.rtt):null,
    jitter:samples.length>1?Math.round(sum/(samples.length-1)):null,
    worst:samples.length?Math.max(...samples):null,join:ws.joinMs??null,
    auth:ws.authMs??null};
}
// Keep only the freshest overflow pose. Recheck the rate budget before delivery.
function deferPose(ws,deliver,wait,now=performance.now()){
  if(ws.pendingPose)count("Superseded pose");
  ws.pendingPose={deliver,at:now};
  if(ws.poseTimer)return;
  ws.poseTimer=setTimeout(()=>{
    ws.poseTimer=null;
    const latest=ws.pendingPose;
    ws.pendingPose=null;
    if(!latest)return;
    if(performance.now()-latest.at>150)return count("Expired pose");
    latest.deliver();
  },Math.max(1,Math.ceil(wait)));
}
function cancelPose(ws){
  if(ws.pendingPose)count("Superseded pose");
  clearTimeout(ws.poseTimer);ws.poseTimer=null;ws.pendingPose=null;
}
module.exports={challenge,echo,stats,count,reasons,deferPose,cancelPose};
