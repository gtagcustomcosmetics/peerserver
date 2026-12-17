const test = require("node:test");
const assert = require("node:assert/strict");
const { movementGuard } = require("./movement");

function setup(mode="enforce") {
  let now = 0;
  const logs = [];
  const guard = movementGuard({mode,clock:()=>now,log:(_,entry)=>logs.push(JSON.parse(entry))});
  const move = (p,ms=67,uid="a",room="r") => {
    now += ms;
    return guard({account:{uid},room},p);
  };
  return {move,logs};
}

test("VR launches, drops, headset jitter, and batched delivery",()=>{
  const {move,logs}=setup();
  for(let i=0;i<60;i++) {
    assert.ok(move([i*0.8, 4+Math.sin(i)*0.2, 1],i%5===0 ? 335 : 0));
  }
  assert.ok(move([48,4,1],67));
  for(let i=1;i<=8;i++) assert.ok(move([48,4-4*i,1],67));
  assert.ok(move([0,1.76,0]));
  assert.deepEqual(logs,[]);
});
test("rejects jumps, preserves previous good pose and limits log volume",()=>{
  const {move,logs}=setup();
  assert.ok(move([10,1,0]));
  for(let i=0;i<10;i++) assert.equal(move([66,1,0]),false);
  assert.equal(move([10,55,0]),false);
  assert.ok(move([11,1,0]));
  assert.deepEqual(logs.map(x=>x.reason),["teleport"]);
});
test("small rapid steps exhaust credit and recover after normal motion",()=>{
  const {move,logs}=setup();
  assert.ok(move([0,2,0]));
  const ok = Array.from({length:10},(_,i)=>move([2*i+2,2,0]));
  assert.ok(ok.includes(false));
  assert.equal(logs[0].reason,"speed");
  assert.ok(move([20,2,0],1000));
});
test("independent accounts and rooms, reconnect history, bounds and idle reset",()=>{
  const {move}=setup();
  assert.equal(move([100,2,0]),false);
  assert.ok(move([1,2,0]));
  assert.ok(move([50,1,1],1,"b"));
  assert.ok(move([50,1,1],1,"a","other"));
  assert.equal(move([50,1,1]),false);
  assert.equal(move([1,111,1],16000),false);
  assert.ok(move([50,1,1]));
});
test("desktop return from VR only grants a bounded spawn reset",()=>{
  const {move}=setup();
  assert.ok(move([-40,10,20]));
  assert.equal(move([0,30,0]),false);
  assert.ok(move([0,1.76,0]));
  assert.ok(move([16,1.76,0],1100));
  assert.equal(move([0,1.76,0]),false);
});
test("observe records flags without interrupting players",()=>{
  const {move,logs}=setup("observe");
  assert.ok(move([5,2,0]));
  assert.ok(move([55,2,0]));
  assert.ok(move([55,2,0]));
  assert.ok(move([500,1,0]));
  assert.deepEqual(logs.map(x=>x.reason),["teleport","bounds"]);
  assert.ok(logs.every(x=>x.mode==="observe"));
});
