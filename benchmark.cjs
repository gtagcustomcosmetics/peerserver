const WS=require('ws');
const {once}=require('events');
const {desktop,production}=require("./security/origins");
async function test(url,origin){
 const start=performance.now(), ws=new WS(url,{handshakeTimeout:6000,origin});
 try {
 await once(ws,'open');
 const open=performance.now()-start, times=[];
 for(let i=0;i<20;i++){
 const t=performance.now();
 const pong=once(ws,'pong',{signal:AbortSignal.timeout(1500)});
 ws.ping();await pong; times.push(performance.now()-t);
 await new Promise(r=>setTimeout(r,200));
 }
 times.sort((a,b)=>a-b);
 console.log(url, {open,median:(times[9]+times[10])/2,p95:times[18],max:times[19]});
 } finally {ws.close()}
}
Promise.all([test('ws://relay:9000/relay',desktop),test('wss://peerserver-fr27.onrender.com/relay',production)]).catch(e=>{console.error(e);process.exitCode=1})
