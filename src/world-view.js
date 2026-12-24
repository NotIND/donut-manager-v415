'use strict';
const {AIR,UNKNOWN}=require('./bedrock-palette');
// Frames use only local coordinates. Both editions share an identical mesh layout.
const ranges=[16,24,32,64,128,192,256,384,512];
function viewRange(value){return ranges.includes(value)?value:16;}
// Count columns in the selected square independently of the percentage of
// decoded near cells. Do not expose absolute world positions in the API.
function coverage(p,range,loaded){
 const radius=Math.ceil(range/16),x=Math.floor(p.x/16),z=Math.floor(p.z/16);
 let columns=0;
 for(let i=-radius;i<=radius;i++)for(let j=-radius;j<=radius;j++)
  if(loaded(x+i,z+j))columns++;
 return {radius,columns,total:(2*radius+1)**2};
}
// Sample the surface below the camera separately from overhead structures.
// A single highest-block map loses everything below a roof. Use local Y
// throughout. 0 means missing, 1 means air and other values include a tile ID.
function surface(read,index,range,cx,fy,cz,eyeY,lower){
 const step=range>=384?range/32:8,edge=range/step,width=2*edge+1;
 const heights=Array(width*width).fill(0),ground=heights.slice(),ceiling=heights.slice();
 let sampled=0,extent=0;
 const eye=Math.floor(eyeY);
 for(let z=-edge;z<=edge;z++)for(let x=-edge;x<=edge;x++){
  const dx=x*step,dz=z*step,d=Math.max(Math.abs(dx),Math.abs(dz));
  const at=(z+edge)*width+x+edge;
  let top=0,floor=0,roof=0;
  for(let y=59;y>=-20;y--){
   const b=read(cx+dx,fy+y,cz+dz);
   if(b===UNKNOWN||b.name==='unknown')continue;
   if(!top)top=1;
   if(y<=eye&&!floor)floor=1;
   if(b===AIR||b.name==='air')continue;
   const id=index(b);
   if(id<=1)continue;
   const tile=(y+21)*4096+id;
   if(top===1)top=tile;
   if(y>eye){roof=tile;continue;}
   floor=tile;
   if(y===eye)floor=top;
   break;
  }
  // When the player is high above land, look below the normal vertical
  // band as well. Never project a floor from another column.
  if(floor===1&&lower<fy-20){
   for(let y=fy-21;y>=lower;y--){
    const b=read(cx+dx,y,cz+dz);
    if(b===UNKNOWN||b.name==='unknown')break;
    if(b===AIR||b.name==='air')continue;
    const id=index(b);
    if(id>1)floor=(y-fy+1537)*4096+id;
    break;
   }
  }
  if(top&&d>=32){sampled++;extent=Math.max(extent,d);}
  heights[at]=top;ground[at]=floor;ceiling[at]=roof;
 }
 return {range,step,width,heights,ground,ceiling,extent,sampled};
}
// A height map misses vertical walls between the sample points and can
// turn a farm into a floating roof. Sweep every depth at eye level. Spend
// a separate allowance on each distance band so a busy foreground cannot
// exhaust the whole view. All spans refer to observed blocks, in local units.
function wallSpans(read,index,range,cx,fy,cz,eye){
 const walls=[];
 for(const [start,end,stride] of [[1,32,1],[33,64,1],[65,128,2],[129,256,4],[257,512,8]]){
  const stop=walls.length+1024;
  for(let d=start;d<=Math.min(end,range)&&walls.length<stop;d++){
   for(let side=0;side<4&&walls.length<stop;side++){
    const axis=side<2,sign=side%2?-1:1;
    const x=cx+(axis?sign*d:0),z=cz+(axis?0:sign*d);
    const nx=axis?sign:0,nz=axis?0:sign;
    let last=null;
    for(let u=-d;u<=d&&walls.length<stop;u+=stride){
     const X=x+(axis?0:u),Z=z+(axis?u:0),y=fy+eye;
     const block=read(X,y,Z);
     if(block===AIR||block===UNKNOWN||read(X-nx,y,Z-nz)!==AIR)continue;
     const id=index(block);if(id<=1)continue;
     let lo=eye,hi=eye+1;
     while(lo>0&&read(X,fy+lo-1,Z)===block)lo--;
     while(hi<32&&read(X,fy+hi,Z)===block)hi++;
     // Never fill through a missing column or bridge an opening.
     let width=1;
     for(;width<stride&&u+width<=d;width++){
      const a=X+(axis?0:width),b=Z+(axis?width:0);
      if(read(a,y,b)!==block||read(a-nx,y,b-nz)!==AIR)break;
      let v=lo;while(v<hi&&read(a,fy+v,b)===block)v++;
      if(v<hi)break;
     }
     if(last&&last[2]+last[3]===u&&last[4]===lo&&last[5]===hi&&last[6]===id&&last[3]+width<=8)last[3]+=width;
     else{last=[side,d,u,width,lo,hi,id];walls.push(last);}
    }
   }
  }
 }
 return walls;
}
function sample(p,yaw,pitch,height,read,others,time,radius,minY){
 const range=viewRange(radius);radius=Math.min(32,range);
 const below=12,n=2*radius+1,h=32,fx=Math.floor(p.x)-radius,fy=Math.floor(p.y)-below,fz=Math.floor(p.z)-radius;
 const palette=['air','unknown'],states=[{},{}],indices=new Map([[AIR,0],[UNKNOWN,1]]);
 const cells=new Array(n*h*n);let known=0,k=0;
 function index(b){
  let id=indices.get(b);
  if(id===undefined){
   if(b.name==='air')id=0;
   else if(b.name==='unknown'||palette.length>=4096)id=1;
   else{id=palette.length;palette.push(b.name);states.push(b.states||{});}
   indices.set(b,id);
  }
  return id;
 }
 for(let y=fy;y<fy+h;y++)for(let z=fz;z<fz+n;z++)for(let x=fx;x<fx+n;x++){
  const id=index(read(x,y,z));
  if(id!==1)known++;
  cells[k++]=id;
 }
 const far=range>32?surface(read,index,range,fx+radius,fy,fz+radius,p.y-fy+height,Math.max(fy-384,minY??fy-20)):undefined;
 const eye=[p.x-fx,p.y-fy+height,p.z-fz],entities=[];
 if(far)far.walls=wallSpans(read,index,range,fx+radius,fy,fz+radius,Math.floor(eye[1]));
 for(const other of others){
  if(entities.length>=128)break;
  const q=other?.position;if(!q)continue;
  const local=[q.x-fx,q.y-fy,q.z-fz];
  if(!local.every(Number.isFinite)||local.some((v,i)=>v<0||v>(i===1?h:n)))continue;
  entities.push({name:String(other.name||other.type||'entity').slice(0,60),pos:local,width:Math.max(.1,Math.min(4,Number(other.width)||.6)),height:Math.max(.1,Math.min(6,Number(other.height)||1.8)),yaw:Number(other.yaw)||0});
 }
 return {time,n,h,palette,states,cells,known,eye,yaw,pitch,entities,...(far?{far}:{})};
}
function worldSnapshot(bot,time=Date.now(),radius=16){
 const e=bot.entity,p=e?.position;
 if(!p||typeof p.offset!=='function'||typeof bot.blockAt!=='function'||![p.x,p.y,p.z,e.yaw,e.pitch].every(Number.isFinite))throw Error('World view not ready. Wait for spawn and chunks.');
 const height=Number.isFinite(e.eyeHeight)&&e.eyeHeight>0&&e.eyeHeight<3?e.eyeHeight:bot.getControlState?.('sneak')?1.27:1.62;
 const cache=new Map(),columns=new Map(),fast=typeof bot.world?.getColumn==='function';
 const local={x:0,y:0,z:0};
 let failedColumns=0;
 const minY=Number.isInteger(bot.game?.minY)?bot.game.minY:-64;
 const maxY=minY+(Number.isInteger(bot.game?.height)?bot.game.height:384);
 function column(x,z){
  const key=x*8388608+z;
  if(!columns.has(key)){
   try{columns.set(key,bot.world.getColumn(x,z));}
   catch{columns.set(key,null);failedColumns++;}
  }
  return columns.get(key);
 }
 function read(x,y,z){
  let state;
  if(fast){
   const col=column(x>>4,z>>4);
   if(!col)return UNKNOWN;
   if(y<minY||y>=maxY)return AIR;
   if(typeof col.getBlockStateId==='function'){
    local.x=x&15;local.y=y;local.z=z&15;
    try{state=col.getBlockStateId(local);}
    catch{columns.set((x>>4)*8388608+(z>>4),null);failedColumns++;return UNKNOWN;}
    if(state!=null&&cache.has(state))return cache.get(state);
   }
  }
  let b;
  try{b=bot.blockAt(p.offset(x-p.x,y-p.y,z-p.z),false);}
  catch{
   if(!fast)throw Error('Java terrain is not ready yet.');
   columns.set((x>>4)*8388608+(z>>4),null);failedColumns++;return UNKNOWN;
  }
  if(!b)return UNKNOWN;
  const name=b.name||'unknown';
  const key=state??b.stateId??(name+JSON.stringify(b.getProperties?.()||{}));
  if(!cache.has(key))cache.set(key,['air','cave_air','void_air'].includes(name)?AIR:{name,states:b.getProperties?.()||{}});
  return cache.get(key);
 }
 return {...sample(p,e.yaw,e.pitch,height,read,Object.values(bot.entities||{}).filter(o=>o!==e),time,radius,fast?minY:undefined),coverage:fast?coverage(p,viewRange(radius),column):undefined,decodeWarnings:failedColumns,version:bot.version||'1.21.11',edition:'java'};
}
module.exports={worldSnapshot,sample,viewRange,coverage};
