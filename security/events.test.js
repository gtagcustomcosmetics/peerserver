const test=require("node:test"), assert=require("node:assert/strict");
const {events}=require("./events"), {tracker}=require("./watch");
test("group bursts, ignore unknown input and expire old hits",()=>{
  let now=0;
  const e=events(()=>now,()=>{});
  e.record("secret");e.record("moderationDenied");now=61000;
  e.record("moderationDenied");e.record("moderationDenied");
  assert.equal(e.snapshot().history.length,0);
  for(let i=0;i<100;i++)e.record("moderationDenied");
  assert.equal(e.snapshot().history.length,1);
  now+=300001;for(let i=0;i<3;i++)e.record("moderationDenied");
  assert.equal(e.snapshot().history.length,2);
  assert.ok(!JSON.stringify(e.snapshot()).includes("secret"));
});
test("incident and recovery each fire once; alerts deduplicated after restart",()=>{
  const t=tracker();
  for(let i=0;i<5;i++)t.check("Render",false);
  t.check("Render",true);t.check("Render",true);
  assert.deepEqual(t.history.map(x=>x.key),["unreachable","recovered"]);
  const e=events(Date.now,()=>{});
  e.record("floodDisconnect");t.ingest(e.snapshot());
  const fresh=tracker(t.history);fresh.ingest(e.snapshot());
  assert.equal(fresh.history.length,3);
});
test("dashboard script parses",()=>{
  new (require("node:vm").Script)(require("node:fs").readFileSync(__dirname+"/app.js","utf8"));
});
