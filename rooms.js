"use strict";
function lobbyMap(id,prefix){
  if(typeof id!=="string"||!id.startsWith(prefix))return null;
  const match=/^-r(-m)?(?:-pub-(?:[2-9]|[12][0-9]|30)|-room-([A-Z0-9]{1,16}))?$/.exec(id.slice(prefix.length));
  if(!match)return null;
  const map=match[1]?"M":"F",code=match[2];
  if(code&&/^[FM][A-Z0-9]{3}$/.test(code)){
    if(code[0]!==map||/^[FM][0-9][A-Z][0-9]$/.test(code))return null;
  }
  return map;
}
module.exports=lobbyMap;
