const test=require("node:test");
const assert=require("node:assert/strict");
const {createMatches}=require("./matches");

function setup(count,blocked) {
  const players=[];
  let now=0,owner=0;
  const matches=createMatches({blocked,clock:()=>now,pick:()=>0,hostFor:ws=>ws.index===owner,
    current:ws=>!ws.closed,send:(ws,state)=>ws.messages.push(state)});
  const join=(index,peerId="p"+index,room="one")=>{
    const ws={index,room,peerId,messages:[],account:{uid:"account"+index}};
    assert.ok(matches.join(ws));
    players.push(ws);
    return ws;
  };
  for(let i=0;i<count;i++)join(i);
  return {matches,players,join,host:i=>owner=i,mode:(v,i=0)=>matches.mode(players[i],v),
    state:(i=0)=>players[i].messages.at(-1),advance:ms=>now+=ms,
    pose:(i,x,hand=x)=>{
      const d={p:[x,2,0],h:[hand,2,0,x,2,0]};
      matches.pose(players[i],d);
      return d;
    },tick:()=>matches.tick()};
}

test("classic transfer uses live poses, server head start and cooldown",()=>{
  const {mode,advance,pose,tick,state}=setup(2);
  assert.equal(mode("tag",1),false);
  assert.equal(mode("freeze"),false);
  assert.ok(mode("tag"));
  assert.equal(mode("free"),false);
  pose(0,10);pose(1,11);tick();
  assert.deepEqual(state().tagged,["p0"]);
  advance(5001);tick();
  assert.deepEqual(state().tagged,["p0"]); // stale contacts
  pose(0,10);pose(1,11);tick();
  assert.deepEqual(state().tagged,["p1"]);
  assert.deepEqual(state().scores,[["p0",1,0],["p1",0,0]]);
  assert.deepEqual(state(),state(1));
  advance(699);pose(0,10);pose(1,11);tick();
  assert.deepEqual(state().tagged,["p1"]);
  advance(2);tick();assert.deepEqual(state().tagged,["p0"]);
  advance(300000);assert.ok(mode("free"));assert.equal(state().phase,"wait");
});

test("reject implausible reach and jump for scoring, accept real hand contact",()=>{
  const {mode,advance,pose,tick,state}=setup(2);
  mode("tag");advance(5001);
  pose(0,10,30);pose(1,30);tick();assert.deepEqual(state().tagged,["p0"]);
  advance(67);pose(0,30);tick();assert.deepEqual(state().tagged,["p0"]);
  advance(2000);pose(0,10,11.7);pose(1,12);tick();
  assert.deepEqual(state().tagged,["p1"]);
});

test("freeze anchors, saves, grace, freeze win and restart",()=>{
  const {mode,advance,pose,tick,state}=setup(3);
  mode("freeze");advance(5000);
  pose(0,5);pose(1,6);pose(2,9);tick();
  assert.deepEqual(state().frozen,["p1"]);
  advance(200);assert.equal(pose(1,22).p[0],6);
  pose(2,7);tick();assert.equal(state().ev,"thaw");
  assert.deepEqual(state().scores[2],["p2",0,1]);
  advance(1900);pose(0,5);pose(1,6);pose(2,10);tick();
  assert.deepEqual(state().frozen,[]);
  advance(101);tick();assert.deepEqual(state().frozen,["p1"]);
  advance(100);pose(2,5);tick();assert.equal(state().phase,"over");
  advance(6000);tick();assert.equal(state().ev,"start");assert.deepEqual(state().frozen,[]);
});

test("infection, late infection, room isolation, automatic restart and departure",()=>{
  const {mode,advance,pose,tick,state,join,matches,players}=setup(4);
  mode("tag");assert.ok(state().ls);
  join(4);assert.ok(state().tagged.includes("p4"));
  const outsider=join(5,"another","two");
  advance(5000);
  for(let i=0;i<4;i++) pose(i,20);
  tick();tick();tick();
  assert.equal(state().phase,"over");
  assert.equal(outsider.messages.at(-1).mode,"free");
  advance(6000);tick();assert.equal(state().tagged.length,1);
  matches.leave(players[4]);matches.leave(players[3]);assert.equal(state().ls,false);
  matches.leave(players[0]);assert.equal(state(1).phase,"play");
  matches.leave(players[2]);assert.equal(state(1).phase,"wait");
});

test("host migration preserves room, clock, and one identity per account",()=>{
  const {mode,join,players,state,matches,host,advance}=setup(3);
  mode("tag");matches.leave(players[0]);host(1);
  const extra=join(1,"one");
  assert.equal(state(1).scores.length,2);
  assert.equal(state(1).scores[0][0],"p1");
  assert.equal(mode("free",1),false);
  assert.equal(mode("free",2),false);
  matches.leave(extra);advance(300000);assert.ok(mode("free",1));
});

test("cap at ten accounts and reclaim empty rooms",()=>{
  const {players,matches,join,mode}=setup(10);
  assert.ok(mode("freeze"));assert.equal(players[0].messages.at(-1).tagged.length,2);
  assert.equal(matches.join({room:"one",account:{uid:"extra"}}),false);
  for(const ws of players)matches.leave(ws);
  assert.equal(join(11).messages.at(-1).mode,"free");
});

test("a wall stops body contact and hand reach in both directions",()=>{
  for(const [x,hand,y] of [[10,10,11],[10,11.45,12],[12,10.5,10],[10,11.6,12]]){
    let wall=true;
    const {mode,advance,pose,tick,state}=setup(2,(a,b,c,d)=>wall&&(a-10.8)*(d-10.8)<0);
    mode("tag");advance(5001);pose(0,x,hand);pose(1,y);tick();
    assert.deepEqual(state().tagged,["p0"]);
    wall=false;tick();
    assert.deepEqual(state().tagged,["p1"]);
  }
});

test("map blocks the scoreboard but leaves the entrance open",{skip:!require("./contact-map").active},()=>{
  const blocked=require("./contact-map");
  assert.ok(blocked(2.7,2.1,-3.6,3.3,2.1,-4.4));
  assert.ok(blocked(3.3,2.1,-4.4,2.7,2.1,-3.6));
  assert.ok(!blocked(4.3,2.1,-2.4,4.9,2.1,-3.2));
  assert.ok(!blocked(-2.5,2,-14,-2.5,2,-16));
});
