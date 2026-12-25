const test=require("node:test"),assert=require("node:assert/strict");
const map=id=>require("./rooms")("game-r"+id,"game");
test("private codes have independent map rooms and reserved codes cannot be shadowed",()=>{
  assert.equal(map("-room-TEST"),"F");
  assert.equal(map("-m-room-TEST"),"M");
  assert.equal(map("-m-pub-30"),"M");
  for(const id of ["-m-room-F123","-room-M123","-room-F3H9","-m-room-M4P9","-m-pub-31"])assert.equal(map(id),null);
});
test("Mountains wall blocks contact only on Mountains",{skip:!require("./contact-map").active},()=>{
  const forest=require("./contact-map");
  const wall=[27.8,1.053,2.611,28.2,1.053,2.611];
  assert.ok(forest.mountains(...wall));
  assert.ok(!forest(...wall));
});
test("codes survive handoffs, expire after vacancy and never apply to private rooms",async()=>{
  const relays=new Map(),codes=require("./public-codes")(relays,10);
  const room="game-r",code=codes.codeFor(room,"F");
  assert.equal(codes.codeFor(room+"-room-TEST","F"),undefined);
  codes.release(room);
  assert.equal(codes.codeFor(room,"F"),code);
  await new Promise(r=>setTimeout(r,25));
  assert.equal(codes.lookup(code),1);
  codes.release(room);
  await new Promise(r=>setTimeout(r,25));
  assert.equal(codes.lookup(code),null);
});
