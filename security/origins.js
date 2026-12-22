"use strict";
const production = "https://webtag.gtagcustomcosmetics.workers.dev";
const desktop = "http://127.0.0.1:18080";

function policy(env=process.env) {
  // Production is the default. A Render service must never inherit test sites.
  const local=env.DOCKER_GAME==="1" && !env.RENDER && !env.RENDER_EXTERNAL_HOSTNAME;
  const allowed=new Set(local?[desktop,"http://localhost:18080"]:[production]);
  if(local && env.TEST_GAME_ORIGIN){
    if(!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(env.TEST_GAME_ORIGIN))
      throw Error("TEST_GAME_ORIGIN must be one exact HTTPS Quick Tunnel origin");
    allowed.add(env.TEST_GAME_ORIGIN);
  }
  const accept=origin=>allowed.has(origin);
  function http(record) {
    return (req,res,next)=>{
      res.vary("Origin");
      const origin=req.headers.origin;
      if(!accept(origin)){
        record("originDenied",origin,"HTTP");
        return res.status(403).end();
      }
      res.set("Access-Control-Allow-Origin",origin);
      if(req.method==="OPTIONS"){
        res.set("Access-Control-Allow-Methods","GET, HEAD, OPTIONS");
        res.set("Access-Control-Allow-Headers","Content-Type, Cache-Control, Pragma");
        return res.status(204).end();
      }
      next();
    };
  }
  return {accept,http};
}
module.exports={production,desktop,policy};
