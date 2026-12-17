const test=require("node:test"),assert=require("node:assert/strict");
const {activity,ping,pong}=require("./activity");
const socket=(uid,room)=>({account:{uid},room,readyState:1,ping(){}});
test("deduplicate aliases, exclude disconnected users and redact lobby codes",()=>{
 const a=socket("name","x-room-SECRET"), b=socket("two","x-room-SECRET");
 const c=socket("three","x"), d=socket("four","x");
 d.readyState=3;
 ping(a);pong(a,Buffer.from("bad"));assert.equal(a.measured,undefined);
 pong(a,a.probe);a.rtt=100;
 b.measured=performance.now();b.rtt=50;
 c.measured=performance.now()-30000;c.rtt=10;
 assert.deepEqual(activity([a,b,c,d,socket("name",a.room),socket("invalid","x")],s=>s.account.uid!=="invalid"),
 {players:3,lobbies:[{private:true,players:2},{private:false,players:1}],latency:75,measured:2});
 assert.equal(activity([],()=>true).latency,null);
});
test("one maximum per minute, gaps preserved and old samples removed",()=>{
 const {trend}=require("./trend");
 const a=trend([[0,100],[60000,1]],4,86400000);
 assert.deepEqual(trend(a,2,86401000),[[60000,1],[86400000,4]]);
 assert.deepEqual(trend(a,6,86402000).at(-1),[86400000,6]);
});
