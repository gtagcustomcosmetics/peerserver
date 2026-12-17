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
 {players:3,roster:[100,50,null].map(latency=>({username:"Unnamed player",latency})),lobbies:[{private:true,players:2},{private:false,players:1}],latency:75,measured:2});
 assert.equal(activity([],()=>true).latency,null);
});
test("one maximum per minute, gaps preserved and old samples removed",()=>{
 const {trend}=require("./trend");
 const a=trend([[0,100],[60000,1]],4,86400000);
 assert.deepEqual(trend(a,2,86401000),[[60000,1],[86400000,4]]);
 assert.deepEqual(trend(a,6,86402000).at(-1),[86400000,6]);
});
test("dashboard shows populated rooms, latency, rolling peak and stale state",()=>{
 const nodes={};
 function node(){return {append(...children){this.children=children},replaceChildren(...children){this.children=children},
   setAttribute(){},getContext(){return {scale(){},fillText(){},fillRect(){}}}}}
 const context={window:{devicePixelRatio:1,addEventListener(){}},document:{createElement:node,getElementById:id=>nodes[id]??=node()}};
 const source=require("node:fs").readFileSync(__dirname+"/app.js","utf8").replace("refresh();setInterval(refresh,10000);","");
 require("node:vm").runInNewContext(source,context);
 const now=Date.now(),series=[[Math.floor(now/60000)*60000,7]];
 const feed={at:now,activity:{players:3,latency:46,measured:3,lobbies:[{private:true,players:2},{private:false,players:1}]}};
 context.renderActivity(feed,series,true,[{username:"Example",latency:46},{username:"Test",latency:null}]);
 assert.equal(nodes.roster.children[0].children[1].textContent,"46 ms");
 assert.equal(nodes.roster.children[1].children[1].textContent,"Measuring…");
 assert.deepEqual(Array.from(nodes.stats.children,c=>c.children[0].textContent),[3,2,"46 ms",7]);
 assert.equal(nodes.rooms.children[0].children[1].textContent,"2 players");
 context.renderActivity(feed,series,false);
 assert.equal(nodes.roster.children.length,0);
 assert.equal(nodes.stats.children[0].children[0].textContent,"—");
});
test("only display names and recent RTT leave the relay",()=>{
 const a=socket("secret","private");
 a.account.name="Example";
 assert.deepEqual(activity([a],()=>true).roster,[{username:"Example",latency:null}]);
 a.account.name="test@example.org";
 assert.equal(activity([a],()=>true).roster[0].username,"Unnamed player");
});
