const test=require("node:test"),assert=require("node:assert/strict");
const {site,clean}=require("./denials");
const {events}=require("./events");
const {tracker}=require("./watch");
test("deny logs keep only a reported host, never credentials, URLs or literal IPs",()=>{
 assert.equal(site("https://GTAGcustomcosmetics.github.io:443"),"gtagcustomcosmetics.github.io");
 assert.equal(site(),"missing");assert.equal(site("null"),"opaque");
 for(const s of ["http://192.168.1.5","http://[::1]","http://127.1"])assert.equal(site(s),"ip-literal");
 for(const s of ["https://a:b@example.com","https://site.test/?token=abc","https://foo.test, https://bar.test","https://@everyone","https://foo.test\n"])assert.equal(site(s),"invalid");
 assert.deepEqual(clean([{host:"@everyone",kind:"HTTP",count:3}],true),[]);
});
test("individual denials appear immediately, mixed alerts summarize last ten, and state is bounded",()=>{
 let now=Date.now();const e=events(()=>now,()=>{}),t=tracker();
 e.record("originDenied",undefined,"Relay");
 assert.equal(e.snapshot().blocked[0].host,"missing");
 for(let i=0;i<9;i++)e.record("originDenied","https://example.org","PeerJS");
 t.ingest(e.snapshot(),"Render");
 assert.deepEqual(t.history[0].origins[0],{host:"example.org",kind:"PeerJS",count:9});
 for(let i=0;i<100;i++)e.record("originDenied","https://"+i+".example.org","HTTP");
 assert.equal(e.snapshot().blocked.length,64);assert.equal(e.snapshot().history.length,1);
 now+=3600001;assert.equal(e.snapshot().blocked.length,0);
});
