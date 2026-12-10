(function(){
 'use strict';
 const config=JSON.parse(document.getElementById('atlas-auto-config').textContent),bar=document.getElementById('autoUpdateBar'),text=document.getElementById('autoUpdateText'),checkButton=document.getElementById('checkAtlasUpdate'),applyButton=document.getElementById('applyAtlasUpdate');
 const revision=A.buildRevision||A.capturedAt,skipKey='capability-atlas-applied-revision-v1';
 let checking=false,interacted=false,pendingRevision=null;
 document.addEventListener('pointerdown',()=>{interacted=true},{once:true});
 document.addEventListener('keydown',()=>{interacted=true},{once:true});
 function show(phase,message){bar.dataset.phase=phase;text.textContent=message}
 function apply(){
  if(!pendingRevision)return;
  try{sessionStorage.setItem(skipKey,pendingRevision)}catch{}
  location.reload();
 }
 function busy(){return interacted||!document.getElementById('overlay').hidden||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)}
 async function request(path,method='GET'){
  const response=await fetch(config.url+path,{method,headers:{'X-Atlas-Token':config.token,...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body:'{}'}:{}),mode:'cors',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(6000)});
  if(!response.ok)throw new Error('HTTP '+response.status);
  return response.json();
 }
 async function check(manual=false){
  if(checking)return;
  if(!config){show('offline','当前为离线副本；可继续浏览已保存的目录。');return}
  checking=true;checkButton.disabled=true;applyButton.hidden=true;
  show('checking',manual?'正在手动检查本机目录…':'正在读取今日自动检查状态…');
  try{
   let status=await request(manual?'/api/check/manual':'/api/check','POST');const deadline=Date.now()+180000;
   if(status.phase==='checking')show('checking','正在检查本机技能与插件…');
   while(status.phase==='checking'){
    if(Date.now()>deadline)throw new Error('timeout');
    await new Promise(resolve=>setTimeout(resolve,750));status=await request('/api/status');
   }
   if(status.phase==='error'){show('error',status.dailyLimitReached?'最近一次检查未完成，可点击“检查更新”手动重试。':'更新未完成，当前页面已保留。'+(status.message||''));return}
   if(status.phase!=='ready'){show('offline','更新助手已重启，点击“检查更新”重试。');return}
   const time=status.checkedAt?new Date(status.checkedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):'';
   if(status.revision&&status.revision!==revision){
    pendingRevision=status.revision;
    if(!busy()){show('ready','目录已更新，正在载入…');apply()}
    else{show('ready','新目录已准备好；可在阅读或输入完成后载入。');applyButton.hidden=false}
   }else if(status.dailyLimitReached){
    show('current','今日已自动检查，可随时手动检查。');
   }else show('current','已检查'+(time?' · '+time:'')+' · 未发现变化');
  }catch{show('offline','未连接到本机更新助手，当前页面仍可使用。');}
  finally{checking=false;checkButton.disabled=false}
 }
 checkButton.addEventListener('click',()=>check(true));applyButton.addEventListener('click',apply);
 if(config?.mode==='knowledge-only'){show('current','演示目录 · 本地知识库已配置');checkButton.hidden=true;return}
 let applied=null;try{applied=sessionStorage.getItem(skipKey);sessionStorage.removeItem(skipKey)}catch{}
 if(applied&&applied===revision){show('current','已自动载入最新目录 · 标签已保留');}
 else check();
 // No interval, visibility handler, or periodic scan. Only page load and the explicit button check.
})();
