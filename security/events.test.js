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
const {generateKeyPairSync}=require("node:crypto");
const {install,verifier,authorization,path}=require("./feed");
test("feed accepts only current, one-use requests signed by the monitor",async t=>{
  const pair=generateKeyPairSync("ed25519"),other=generateKeyPairSync("ed25519");
  const app=require("express")(),eventsMock=events(Date.now,()=>{});
  eventsMock.record("monitorStarted");
  install(app,eventsMock,verifier(pair.publicKey));
  const server=app.listen(0,"127.0.0.1");
  t.after(()=>{server.close();server.closeAllConnections()});
  await require("node:events").once(server,"listening");
  const read=token=>fetch("http://127.0.0.1:"+server.address().port+path,
    {method:"POST",headers:token?{Authorization:token}:{}});
  for(const token of [null,authorization(other.privateKey),authorization(pair.privateKey,Date.now()-120000)]){
    assert.equal((await read(token)).status,403);
  }
  const auth=authorization(pair.privateKey);
  const r=await read(auth);
  assert.equal(r.status,200);
  assert.match(r.headers.get("cache-control"),/no-store/);
  const snapshot=await r.json();
  assert.deepEqual(Object.keys(snapshot).sort(),["counts","history","version"]);
  const state=tracker();
  state.ingest(snapshot,"Render");state.ingest(snapshot,"Render");
  assert.equal(state.history.length,1);
  assert.equal(state.history[0].source,"Render");
  assert.equal(state.history[0].key,"monitorStarted");
  assert.equal((await read(auth)).status,403);
});
test("production uses only the official origin; Docker allows one exact tunnel",()=>{
  const {production,desktop,policy}=require("./origins");
  const env={DOCKER_GAME:"1",TEST_GAME_ORIGIN:"https://trial.trycloudflare.com"};
  const local=policy(env);
  for(const site of [env.TEST_GAME_ORIGIN,desktop,"http://localhost:18080"])assert.ok(local.accept(site));
  assert.equal(local.accept(production),false);
  assert.equal(local.accept("https://other.trycloudflare.com"),false);
  assert.throws(()=>policy({...env,TEST_GAME_ORIGIN:"*"}));
  for(const prod of [policy({}),policy({...env,RENDER:"true"})]){
    assert.ok(prod.accept(production));
    for(const site of [null,"null",undefined,desktop,env.TEST_GAME_ORIGIN,production+":8443",
      production+"/",production+".example.org",production.replace("https:","http:"),production+", "+production])
      assert.equal(prod.accept(site),false);
  }
});
test("roster requires explicit opt-in and trusted viewer",()=>{
 const {canView}=require("./watch");
 const env={DASHBOARD_HOST:"dashboard:8452",ROSTER_VIEWERS:"one,two"};
 const h={host:env.DASHBOARD_HOST,"x-webtag-roster":"1"};
 for(const login of ["one","two","other","",undefined]){
   assert.equal(canView({...h,"tailscale-user-login":login},env),["one","two"].includes(login));
 }
 assert.equal(canView({host:"127.0.0.1:19001"},env),false);
 assert.equal(canView({...h,host:"127.0.0.1:19001"},env),true);
});
