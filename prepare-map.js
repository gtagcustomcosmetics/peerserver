"use strict";
const fs=require("node:fs");
const hash=b=>require("node:crypto").createHash("sha256").update(b).digest("hex");
const expected="c1fc39fabbaae4c2cda420b5088938bb764f1c285e151782663927299a3cf46c";
const mountainHash="5b54675a974eb579bb48881142aae4e55dc7c1b935f2fbc1eb7ddc85be88117f";
async function build(file,mountain=false){
  const data=file?fs.readFileSync(file):Buffer.from(await (await fetch(
    "https://webtag.gtagcustomcosmetics.workers.dev/"+(mountain?"wt.mountains.glb":"Empty_Rolling_Plain.glb"),
    {signal:AbortSignal.timeout(60000),redirect:"error"})).arrayBuffer());
  if(hash(data)!==(mountain?mountainHash:expected))throw Error("Unexpected game map. Verify the new geometry before deployment.");
  // Only parse this pinned map: flat TRS nodes, packed float positions and uint16 indices.
  const n=data.readUInt32LE(12),g=JSON.parse(data.subarray(20,20+n));
  function accessor(i,Type,size){
    const a=g.accessors[i],v=g.bufferViews[a.bufferView];
    return new Type(data.buffer,data.byteOffset+28+n+(v.byteOffset||0)+(a.byteOffset||0),size*a.count);
  }
  const triangles=new Float32Array((mountain?10166:125158)*9);
  let k=0;
  for(const node of g.nodes){
    if(node.mesh==null)continue;
    const [x,y,z,w]=node.rotation||[0,0,0,1],s=node.scale||[1,1,1],t=node.translation||[0,0,0];
    for(const p of g.meshes[node.mesh].primitives){
      const pos=accessor(p.attributes.POSITION,Float32Array,3);
      for(const i of accessor(p.indices,Uint16Array,1)){
        const a=pos[i*3]*s[0],b=pos[i*3+1]*s[1],c=pos[i*3+2]*s[2];
        triangles[k++]=(1-2*(y*y+z*z))*a+2*(x*y-z*w)*b+2*(x*z+y*w)*c+t[0];
        triangles[k++]=2*(x*y+z*w)*a+(1-2*(x*x+z*z))*b+2*(y*z-x*w)*c+t[1];
        triangles[k++]=2*(x*z-y*w)*a+2*(y*z+x*w)*b+(1-2*(x*x+y*y))*c+t[2];
      }
    }
  }
  if(k!==triangles.length)throw Error("Incomplete map");
  const bytes=Buffer.concat([Buffer.from(triangles.buffer),fs.readFileSync(__dirname+(mountain?"/mountains-fixtures.bin":"/fixtures.bin"))]);
  fs.writeFileSync(__dirname+(mountain?"/mountains.bin":"/map.bin"),bytes);
}
if(process.argv[2]||process.env.RENDER||process.env.RENDER_GIT_COMMIT||process.env.WEBTAG_COLLISION==="1")
  (process.argv[2]==="--mountains"?build(process.argv[3],true):
    process.argv[2]&&process.argv[2]!=="--download"?build(process.argv[2]):
    Promise.all([build(null),build(null,true)]))
    .catch(e=>{console.error(e.message);process.exitCode=1});
