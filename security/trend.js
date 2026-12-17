"use strict";
function trend(points,peak,now=Date.now()){
  const minute=Math.floor(now/60000)*60000;
  const next=points.filter(([at])=>at>minute-86400000 && at<=minute);
  const last=next.at(-1);
  if(last?.[0]===minute) last[1]=Math.max(last[1],peak);
  else next.push([minute,peak]);
  return next;
}
module.exports={trend};
