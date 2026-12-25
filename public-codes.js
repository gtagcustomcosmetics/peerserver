"use strict";
const {randomInt}=require("node:crypto");
const letters="ABCDEFGHJKLMNPQRSTUVWXYZ";
module.exports=function publicCodes(relays,delay=15000){
  const codes=new Map();
  function codeFor(room,map){
    if(!room||room.includes("-room-"))return;
    const entry=codes.get(room);
    if(entry){
      clearTimeout(entry.timer);
      return entry.code;
    }
    const used=new Set([...codes.values()].map(v=>v.code));
    let code;
    do {
      code=map+randomInt(10)+letters[randomInt(letters.length)]+randomInt(10);
    } while(used.has(code));
    codes.set(room,{code,slot:Number(/-pub-(\d+)$/.exec(room)?.[1]||1)});
    return code;
  }
  function release(room){
    const entry=codes.get(room);
    if(!entry||[...relays.values()].some(ws=>ws.room===room))return;
    // Keep the code through a brief reconnect or host handoff.
    entry.timer=setTimeout(()=>codes.delete(room),delay);
    entry.timer.unref();
  }
  function lookup(code){
    for(const entry of codes.values())if(entry.code===code)return entry.slot;
    return null;
  }
  return {codeFor,release,lookup};
};
