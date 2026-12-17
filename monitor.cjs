module.exports=(ws,account)=>{
 if(!account)return;
 const session=require('crypto').randomUUID().slice(0,8);
 const name=String(account.name||'unnamed').replace(/[^a-z0-9 _-]/gi,'').slice(0,24);
 const log=(event,data={})=>console.log('METRIC',JSON.stringify({session,name,event,...data}));
 log('connected');
 let sent,tag,seq=0;
 function ping(){
   if(ws.readyState!==1)return;
   tag='measure'+(++seq);sent=performance.now();ws.ping(tag)
 }
 ws.on('pong',buf=>{
   if(buf.toString()!==tag)return;
   log('rtt',{ms:Math.round((performance.now()-sent)*10)/10});tag=null
 });
 const timer=setInterval(ping,3000);
 ws.once('close',()=>{clearInterval(timer); log('left')});
 ping()
}
