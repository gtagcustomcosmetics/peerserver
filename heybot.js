const {createHash,randomUUID}=require('node:crypto');
// Pin the account, never a mutable display name. No audio or transcript logs.
const botHash='93df56bf7481c23faaef9db975fe183fb6d9d80b67af2125a1d0d76ad8aa2a5d';
module.exports=function voiceRelay(relays,current,out,room,expected=botHash){
  const jobs=new Map();
  function linked(player,bot){
    return current(player)&&current(bot)&&player.room===room&&bot.room===room&&player.links.has(bot.peerId);
  }
  return (ws,m)=>{
    if(m.s==='heyResult'){
      const job=jobs.get(m.key);
      if(!job||job.bot!==ws)return;
      jobs.delete(m.key);
      if(linked(job.player,ws))out(job.player,{s:'heyResult',key:job.key,
        question:typeof m.question==='string'&&m.question.length<=56?m.question:'',
        error:m.error===true});
      return;
    }
    if(m.s!=='heyAudio'||ws.room!==room||typeof m.key!=='string'||!/^[-a-f0-9]{36}$/.test(m.key))return;
    const now=Date.now();
    if(m.i===0){
      if(now<(ws.account.voiceAfter||0))return;
      ws.account.voiceAfter=now+700;
      ws.voice={key:m.key,parts:[],end:now+5000};
    }
    const v=ws.voice;
    if(!v||v.key!==m.key||now>v.end||m.i!==v.parts.length||m.i>=22||
       typeof m.data!=='string'||m.data.length>16384||!m.data.length||!/^[A-Za-z0-9+/]+={0,2}$/.test(m.data))return;
    v.parts.push(m.data);
    if(m.last!==true)return;
    ws.voice=null;
    const audio=v.parts.join('');
    const fail=()=>out(ws,{s:'heyResult',key:v.key,error:true});
    if(audio.length<10668||audio.length>341336||jobs.size>=3)return fail();
    const bot=Array.from(ws.links,id=>relays.get(id)).find(b=>b&&linked(ws,b)&&
      createHash('sha256').update(b.account.uid).digest('hex')===expected);
    if(!bot||bot.bufferedAmount>65536)return fail();
    const key=randomUUID();
    jobs.set(key,{player:ws,bot,key:v.key});
    setTimeout(()=>{if(jobs.delete(key)&&current(ws))fail()},13000).unref();
    out(bot,{s:'heyListen',key,audio});
  };
};

// Only attach authentication flags on the server. Never relay client claims.
const ownerHash='dac9274ebea8a55ee2bf56efba2e43c4cef26c42205cfffb7fd21d81f9f0c773';
module.exports.verifiedChat=function(data,source,dest,owner=ownerHash,bot=botHash){
  const clean={t:"chat",m:data.m};
  const hash=uid=>createHash('sha256').update(uid).digest('hex');
  if(hash(source)===bot)clean.verifiedBot=true;
  else if(hash(dest)===bot&&hash(source)===owner)clean.verifiedOwner=true;
  return clean;
};
