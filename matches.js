"use strict";
const { randomInt } = require("node:crypto");
const { movementGuard } = require("./movement");

const distance = (p,q) => Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2]);
const fresh = (p,now) => p.pose && now-p.pose.at <= 500;
function touching(a,b,now,blocked) {
  if (!fresh(a,now) || (!b.frozen && !fresh(b,now))) return false;
  const target = b.frozen || b.pose.p;
  const center=([x,y,z])=>[x,y+.4,z];
  const from=center(a.pose.p),to=center(target);
  if(distance(a.pose.p,target)<1.3 && !blocked(...from,...to))return true;
  return a.pose.hands.some(hand => distance(hand,a.pose.p) <= 2.5 && distance(hand,target) < 0.65 &&
    !blocked(...from,...hand) && !blocked(...hand,...to) && !blocked(...from,...to));
}

class Room {
  constructor(pick,send,blocked) {
    this.blocked=blocked;
    this.pick = pick;
    this.send = send;
    this.players = new Map();
    this.mode = "free";
    this.lock = 0;
    this.phase = "wait";
    this.headStart = 0;
    this.infection = false;
    this.sync = 0;
  }
  publish(now,ev,target) {
    const players = [...this.players.values()];
    const state = {s:"match", mode:this.mode, phase:this.phase, ls:this.infection,
      tagged:players.filter(p=>p.it).map(p=>p.id),
      frozen:players.filter(p=>p.frozen).map(p=>p.id),
      scores:players.map(p=>[p.id,p.tags,p.thaws]),
      hs:Math.max(0,this.headStart-now), ml:Math.max(0,this.lock-now),
      ev, v:target?.id};
    for (const p of players) for (const ws of p.sockets) this.send(ws,state);
    this.sync = now+2000;
  }
  reset(now) {
    const pool = [...this.players.values()];
    const freeze = this.mode === "freeze";
    const play = this.mode !== "free" && pool.length >= (freeze ? 3 : 2);
    this.phase = play ? "play" : "wait";
    this.infection = this.mode === "tag" && pool.length >= 4;
    this.headStart = play ? now+5000 : 0;
    for (const p of pool) Object.assign(p,{it:false,frozen:null,grace:0,tags:0,thaws:0});
    if (play) {
      const count = freeze ? Math.ceil(pool.length/5) : 1;
      for (let n=0;n<count;n++) pool.splice(this.pick(pool.length),1)[0].it=true;
    }
    this.publish(now,play ? "start" : "mode");
  }
  roster(now,arrival) {
    const players = [...this.players.values()];
    const freeze = this.mode === "freeze";
    if (this.mode === "free" || players.length < (freeze ? 3 : 2) || this.phase === "wait")
      return this.reset(now);
    if (this.phase === "over") return this.publish(now);
    const taggers = players.filter(p=>p.it);
    if (!taggers.length) return this.reset(now);
    this.infection = !freeze && players.length >= 4;
    if (!freeze && !this.infection && taggers.length > 1) {
      const keep = taggers[this.pick(taggers.length)];
      for (const p of taggers) p.it = p===keep;
    }
    if (this.infection && arrival) arrival.it = true;
    if (!this.finish(now)) this.publish(now,arrival?.it ? "tag" : undefined,arrival);
  }
  finish(now) {
    if (![...this.players.values()].every(p=>p.it || p.frozen)) return false;
    this.phase = "over";
    this.restart = now+6000;
    this.publish(now,"over");
    return true;
  }
  tick(now) {
    if (this.phase === "over" && now>=this.restart) return this.reset(now);
    if (now>=this.sync) this.publish(now);
    if (this.phase !== "play" || now<this.headStart) return;
    const players = [...this.players.values()];
    const freeze = this.mode === "freeze";
    for (const a of players) if (a.it) for (const b of players) {
      if (b.it || b.frozen || b.grace>now || !touching(a,b,now,this.blocked)) continue;
      a.tags++;
      if (freeze) b.frozen = b.pose.p;
      else {
        if (!this.infection) { a.it=false; this.headStart=now+700; }
        b.it=true;
      }
      this.publish(now,"tag",b);
      this.finish(now);
      return;
    }
    if (freeze) for (const a of players) if (!a.it && !a.frozen) for (const b of players) {
      if (!b.frozen || !touching(a,b,now,this.blocked)) continue;
      b.pose=null;
      b.frozen=null;
      b.grace=now+2000;
      a.thaws++;
      return this.publish(now,"thaw",b);
    }
  }
}

function createMatches({send,hostFor,current,clock=()=>performance.now(),pick=randomInt,blocked=()=>false,blockedForRoom=()=>blocked}) {
  const rooms = new Map();
  // Observation still forwards ordinary movement. Only credible poses count for contact.
  const eligible = movementGuard({mode:"enforce",clock,log:()=>{}});
  function join(ws) {
    if (!ws.room) return false;
    if (ws.member) return true;
    const room = rooms.get(ws.room) || new Room(pick,send,blockedForRoom(ws.room));
    const uid = ws.account.uid;
    let p = room.players.get(uid);
    if (!p && room.players.size>=10) return false;
    const added = !p;
    if (added) {
      p = { id:ws.peerId, sockets:new Set(), tags:0, thaws:0, grace:0 };
      room.players.set(uid,p);
      rooms.set(ws.room,room);
    }
    // A migrated host has an ordinary peer and a lobby peer, but one identity.
    if (ws.peerId!==ws.room) p.id=ws.peerId;
    ws.member=p;
    p.sockets.add(ws);
    if (added) room.roster(clock(),p);
    else room.publish(clock());
    return true;
  }
  function leave(ws) {
    const p=ws.member;
    if (!p) return;
    const room=rooms.get(ws.room);
    ws.member=null;
    p.sockets.delete(ws);
    if (p.sockets.size) {
      p.id=p.sockets.values().next().value.peerId;
      return room.publish(clock());
    }
    room.players.delete(ws.account.uid);
    if (!room.players.size) rooms.delete(ws.room);
    else room.roster(clock());
  }
  function mode(ws,value) {
    const room=rooms.get(ws.room), now=clock();
    if (!ws.member || !current(ws) || !hostFor(ws) || !["free","tag","freeze"].includes(value) ||
        value===room.mode || now<room.lock || (value==="freeze" && room.players.size<3)) return false;
    room.mode=value;
    room.lock=now+300000;
    room.reset(now);
    return true;
  }
  function pose(ws,data) {
    const p=ws.member;
    if (!p) return;
    if (p.frozen) {
      // Keep the frozen body anchored while preserving local hand offsets.
      data.h=data.h.map((v,i)=>v+p.frozen[i%3]-data.p[i%3]);
      data.p=p.frozen;
    }
    if (!eligible(ws,data.p)) { p.pose=null; return; }
    p.pose={at:clock(),p:data.p,hands:[data.h.slice(0,3),data.h.slice(3)]};
  }
  function tick() {
    const now=clock();
    for (const room of rooms.values()) {
      for (const p of room.players.values()) for (const ws of p.sockets) if (!current(ws)) leave(ws);
      if (room.players.size) room.tick(now);
    }
  }
  return {join,leave,mode,pose,tick};
}
module.exports={createMatches};
