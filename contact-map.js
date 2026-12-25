"use strict";
// The maximum contact span is short. Index triangles by horizontal cell
// and intersect only the cells overlapped by the candidate contact.
function build(bytes,expected="119597240e5219d89bf65508e5e6ca64459d83c505e33b9e34d561f43d178fa8"){
  if(require("node:crypto").createHash("sha256").update(bytes).digest("hex")!==expected)
    throw Error("Unexpected contact map");
  const t=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4),cells=new Map();
  const cell=x=>Math.floor(x/3);
  for(let i=0;i<t.length;i+=9){
    const xs=[t[i],t[i+3],t[i+6]],zs=[t[i+2],t[i+5],t[i+8]];
    for(let x=cell(Math.min(...xs));x<=cell(Math.max(...xs));x++)
      for(let z=cell(Math.min(...zs));z<=cell(Math.max(...zs));z++){
        const key=x*4096+z;
        if(!cells.has(key))cells.set(key,[]);
        cells.get(key).push(i);
      }
  }
  // Two-sided Moller-Trumbore test, with the ray limited to the segment.
  return function blocked(x,y,z,X,Y,Z){
    const dx=X-x,dy=Y-y,dz=Z-z;
    for(let a=cell(Math.min(x,X));a<=cell(Math.max(x,X));a++)
      for(let b=cell(Math.min(z,Z));b<=cell(Math.max(z,Z));b++)
        for(const i of cells.get(a*4096+b)||[]){
          const u=t[i+3]-t[i],v=t[i+4]-t[i+1],w=t[i+5]-t[i+2];
          const l=t[i+6]-t[i],m=t[i+7]-t[i+1],n=t[i+8]-t[i+2];
          const p=dy*n-dz*m,q=dz*l-dx*n,r=dx*m-dy*l;
          const det=u*p+v*q+w*r;
          if(Math.abs(det)<1e-12)continue;
          const h=x-t[i],j=y-t[i+1],k=z-t[i+2],s=(h*p+j*q+k*r)/det;
          if(s<0||s>1)continue;
          const A=j*w-k*v,B=k*u-h*w,C=h*v-j*u,f=(dx*A+dy*B+dz*C)/det;
          if(f<0||s+f>1)continue;
          const d=(l*A+m*B+n*C)/det;
          if(d>=0&&d<=1)return true;
        }
    return false;
  };
}
const path=__dirname+"/map.bin",fs=require("node:fs");
const active=!!(process.env.RENDER||process.env.RENDER_GIT_COMMIT||process.env.WEBTAG_COLLISION==="1"||fs.existsSync(path));
module.exports=active?build(fs.readFileSync(path)):()=>false;
module.exports.active=active;
module.exports.mountains=active?build(fs.readFileSync(__dirname+"/mountains.bin"),
  "502af76a8487f041e7d9beb8a9231ea6bb5edfa16a23228fc59f7c0a4d53f6cd"):()=>false;
