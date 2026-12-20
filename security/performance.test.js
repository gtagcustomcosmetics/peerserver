const test=require("node:test"),assert=require("node:assert/strict");
const {challenge,echo,stats,deferPose,cancelPose}=require("./performance");
const {packet}=require("../policy");
const {setTimeout:delay}=require("node:timers/promises");
test("game probes require a matching reply, reject replay and expire",()=>{
 const ws={readyState:1}; let msg;
 challenge(ws,(_,m)=>msg=m,100);
 assert.equal(echo(ws,"wrong",110),false);
 assert.equal(echo(ws,msg.key,146),true);
 assert.equal(echo(ws,msg.key,160),false);
 challenge(ws,(_,m)=>msg=m,3100);
 assert.equal(echo(ws,msg.key,3160),true);
 assert.deepEqual(stats(ws,3200),{rtt:60,jitter:14,worst:60,auth:null,join:null});
 assert.equal(stats(ws,14000).rtt,null);
});
test("only the latest excess pose is delivered; a fresh pose cancels pending work",async()=>{
 const ws={},seen=[];
 deferPose(ws,()=>seen.push(1),10);
 deferPose(ws,()=>seen.push(2),10);
 await delay(30);
 deferPose(ws,()=>seen.push(3),10);cancelPose(ws);
 await delay(30);
 assert.deepEqual(seen,[2]);
});
test("burst and malformed inputs have distinct, fixed reason codes",()=>{
 const ws={rates:{},account:{equip:{}}},reasons=[];
 const send=d=>packet(ws,d,false,"id",100,r=>{reasons.push(r);return null});
 const pose={t:"s",p:[0,0,0],h:[0,0,0,0,0,0],hp:0,hr:0,r:0,s:1};
 for(let i=0;i<7;i++)send(pose);
 send({...pose,p:null});send({t:"untrusted"});send({t:"mesh"});
 assert.deepEqual(reasons,["Pose budget","Invalid pose fields","Unknown message type","Host-only message"]);
});
