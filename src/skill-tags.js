(function(root){
 'use strict';
 const MAX_TAGS=5,STORAGE_KEY='capability-atlas-skill-tags-v1';
 const normalize=value=>typeof value==='string'?value.trim().replace(/\s+/gu,' '):'';
 const identity=value=>normalize(value).normalize('NFKC').toLowerCase();
 function keyFor(skill){
  if(skill.entryType==='kb')return 'kb:'+skill.id;
  if(skill.entryType==='cli'||skill.entryType==='api')return skill.entryType+':'+skill.identity;
  const path=String(skill.path||skill.id).replace(/\\/g,'/').toLowerCase();
  return 'source:'+path.replace(/(\/plugins\/cache\/[^/]+\/[^/]+\/)\S+?(\/.*)$/,'$1{version}$2');
 }
 function createStore(storage){
  let state={ok:true,entries:Object.create(null)},problem=null;
  function reload(){
   try{
    const raw=storage.getItem(STORAGE_KEY);
    if(raw===null){state={ok:true,entries:Object.create(null)};problem=null;return true}
    const data=JSON.parse(raw);
    if(!data||data.version!==1||!data.entries||typeof data.entries!=='object'||Array.isArray(data.entries))throw new Error('Invalid tag data');
    const entries=Object.create(null);
    for(const [key,tags] of Object.entries(data.entries)){
     if(!Array.isArray(tags)||tags.length>MAX_TAGS||tags.some(t=>typeof t!=='string'||!normalize(t))||new Set(tags.map(identity)).size!==tags.length)throw new Error('Invalid tags');
     entries[key]=tags.map(normalize);
    }
    state={ok:true,entries};problem=null;return true;
   }catch{state={ok:false,entries:Object.create(null)};problem='read';return false}
  }
  function get(skill){return [...(state.entries[keyFor(skill)]||[])]}
  function write(skill,tags){
   const entries=Object.assign(Object.create(null),state.entries);
   if(tags.length)entries[keyFor(skill)]=tags;else delete entries[keyFor(skill)];
   try{storage.setItem(STORAGE_KEY,JSON.stringify({version:1,entries}));state={ok:true,entries};problem=null;return {ok:true,tags:[...tags]}}
   catch{problem='write';return {ok:false,reason:'storage'}}
  }
  function add(skill,value){
   if(!reload())return {ok:false,reason:'storage'};
   const name=normalize(value),tags=get(skill);
   if(!name)return {ok:false,reason:'empty'};
   if(tags.some(t=>identity(t)===identity(name)))return {ok:false,reason:'duplicate'};
   if(tags.length>=MAX_TAGS)return {ok:false,reason:'limit'};
   return write(skill,[...tags,name]);
  }
  function remove(skill,value){
   if(!reload())return {ok:false,reason:'storage'};
   const tags=get(skill),index=tags.findIndex(t=>identity(t)===identity(value));
   if(index<0)return {ok:false,reason:'missing'};
   return write(skill,tags.filter((_,i)=>i!==index));
  }
  reload();
  return {get,add,remove,reload,entries:()=>Object.entries(state.entries).filter(([,tags])=>tags.length).map(([key,tags])=>[key,[...tags]]),get problem(){return problem}};
 }
 const api={MAX_TAGS,STORAGE_KEY,keyFor,identity,createStore};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.AtlasTags=api;
})(globalThis);
