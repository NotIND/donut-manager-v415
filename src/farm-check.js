'use strict';
// The mark is independent of the Start/Stop journal. Neither file contains
// plain coordinates. A quiet login is a separate observation, never a mark.
const fs=require('node:fs'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const marks=new WeakMap(),lastHomes=new WeakMap(),quiet=new WeakMap();
function digest(...args){return createHash('sha256').update(JSON.stringify(args)).digest('hex');}
// Login packets can name a dimension while transfer packets use an ID.
// Java and Bedrock assign different numbers to the Nether and End.
function aliases(edition,value){
 const bed=edition==='bedrock';
 const groups=[
  ['overworld','minecraft:overworld',0,'0'],
  ['the_nether','nether','minecraft:the_nether',bed?1:-1,bed?'1':'-1'],
  ['the_end','end','minecraft:the_end',bed?2:1,bed?'2':'1']
 ];
 return groups.find(group=>group.includes(value))||[value];
}
function dimension(edition,value){return aliases(edition,value)[0];}
function binding(id,command){return digest(id,command);}
function get(stat){return marks.get(stat)?.record;}
function resting(stat){return quiet.get(stat)?.record;}
function valid(r,id,command){
 return r&&r.key===binding(id,command)&&typeof r.spot==='string'&&/^[0-9a-f]{64}$/.test(r.spot);
}
function restore(stat,id,command,r,rest){
 forget(stat);
 if(valid(r,id,command))marks.set(stat,{record:{key:r.key,spot:r.spot,format:r.format===2?2:1,learned:r.learned===true}});
 else if(valid(rest,id,command))quiet.set(stat,{record:{key:rest.key,spot:rest.spot,format:2}});
}
function forget(stat){lastHomes.delete(stat);marks.delete(stat);quiet.delete(stat);}
function cell(p){return [Math.round(p.x),Math.round(p.y),Math.round(p.z)];}
function record(home,command,point){
 const key=binding(home.s.id,command);
 return {key,format:2,spot:digest(key,home.dimension(),...cell(point))};
}
function location(m,id){
 const d=m.store.read(),a=m.account(id,d),server=d.settings[a.edition];
 const dir=path.join(m.store.dir,'farm-spots');
 const file=path.join(dir,digest(id)+'.json');
 const scope=digest(a.id,a.email,a.edition,server.host,server.port,a.homeCommand,a.farmRevision);
 return {dir,file,scope,command:a.homeCommand};
}
function save(m,id,r){
 const {dir,file,scope,command}=location(m,id);
 if(!valid(r,id,command))throw Error('Destination changed. Refresh this profile.');
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const tmp=file+'.'+randomUUID()+'.tmp';
 try{
  fs.writeFileSync(tmp,JSON.stringify({scope,...r})+'\n',{mode:0o600,flag:'wx'});
  fs.renameSync(tmp,file);
 }finally{try{fs.unlinkSync(tmp);}catch{}}
}
function load(m,id,stat){
 const {file,scope,command}=location(m,id);
 try{
  const r=JSON.parse(fs.readFileSync(file,'utf8'));
  if(r?.scope===scope&&valid(r,id,command))restore(stat,id,command,r);
 }catch(e){
  if(e.code!=='ENOENT')throw e;
  // Import an active 4.13 journal mark once, including manual marks.
  if(get(stat))save(m,id,get(stat));
 }
}
function remove(m,id){
 const {file}=location(m,id);
 try{fs.unlinkSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}
}
function mark(home,command,point,learned=false){
 const r={...record(home,command,point),learned};
 try{save(home.m,home.s.id,r);}
 catch{
  if(!learned)throw Error('Could not save the AFK spot. Check storage and the configured destination.');
  home.m.log(home.s.id,'Could not persist the learned AFK spot. Keeping it for this run.','warning');
 }
 forget(home.stat);
 marks.set(home.stat,{record:r});
}
function rest(home,point){
 quiet.set(home.stat,{record:record(home,home.s.lastHomeCommand,point)});
}
function resume(stat){quiet.delete(stat);}
function nearby(a,b){
 return !!a&&!!b&&Math.abs(a.y-b.y)<=3&&Math.hypot(a.x-b.x,a.z-b.z)<=4;
}
function matches(home,point,source=marks){
 const mark=source.get(home.stat);
 if(!mark||!point)return false;
 const dim=home.dimension(),[x,y,z]=cell(point),cellKey=JSON.stringify([dim,x,y,z]);
 if(mark.cellKey===cellKey)return mark.matches;
 mark.cellKey=cellKey;
 const {key,spot,format}=mark.record;
 const names=format===2?[dim]:aliases(home.s.edition,dim);
 // Search the centre first. Never move the reference along with the bot.
 for(let i of [0,-1,1,-2,2,-3,3,-4,4])for(let k of [0,-1,1,-2,2,-3,3,-4,4]){
  if(i*i+k*k>16)continue;
  for(let j of [0,-1,1,-2,2,-3,3]){
   for(const name of names)if(digest(key,name,x+i,y+j,z+k)===spot)return mark.matches=true;
  }
 }
 return mark.matches=false;
}
function sameRest(home,point){return matches(home,point,quiet);}
function marked(stat){return !!get(stat)&&!get(stat).learned;}
module.exports={dimension,lastHomes,get,restore,forget,mark,matches,marked,load,remove,rest,resting,resume,sameRest,nearby};
