const test=require('node:test');
const assert=require('node:assert/strict');
const Tags=require('../src/skill-tags.js');
const skill={path:'C:/Users/yky/.codex/skills/comsol-docs/SKILL.md'};
const other={path:'C:/Users/yky/.agents/skills/comsol-docs/SKILL.md'};
function memory(){const data=new Map();return{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v))}}

test('a skill has at most five tags, including after a new page instance',()=>{
 const storage=memory(),store=Tags.createStore(storage);
 for(const name of ['常用','科研','待学习','COMSOL','模型'])assert.equal(store.add(skill,name).ok,true);
 assert.equal(store.add(skill,'第六个').reason,'limit');
 const reopened=Tags.createStore(storage);
 assert.deepEqual(reopened.get(skill),['常用','科研','待学习','COMSOL','模型']);
 assert.equal(reopened.add(skill,'第六个').reason,'limit');
});
test('empty and duplicate tags do not consume slots, including case and full-width equivalents',()=>{
 const store=Tags.createStore(memory());
 assert.equal(store.add(skill,'   ').reason,'empty');
 assert.equal(store.add(skill,'  常用  ').ok,true);
 assert.equal(store.add(skill,'常用').reason,'duplicate');
 assert.equal(store.add(skill,'COMSOL').ok,true);
 assert.equal(store.add(skill,'ｃｏｍｓｏｌ').reason,'duplicate');
 assert.deepEqual(store.get(skill),['常用','COMSOL']);
});
test('removing a specific tag frees a slot without changing a different skill',()=>{
 const store=Tags.createStore(memory());
 for(const t of ['一','二','三','四','五'])store.add(skill,t);
 store.add(other,'独立标签');
 assert.equal(store.remove(skill,'三').ok,true);
 assert.equal(store.add(skill,'六').ok,true);
 assert.deepEqual(store.get(skill),['一','二','四','五','六']);
 assert.deepEqual(store.get(other),['独立标签']);
 assert.equal(store.remove(skill,'不存在').reason,'missing');
});
test('plugin version upgrades keep tags while different sources stay separate',()=>{
 const first={path:'C:/Users/yky/.codex/plugins/cache/market/plugin/1.0/skills/example/SKILL.md'};
 const next={path:'C:/Users/yky/.codex/plugins/cache/market/plugin/2.0/skills/example/SKILL.md'};
 const different={path:'C:/Users/yky/.codex/plugins/cache/another-market/plugin/2.0/skills/example/SKILL.md'};
 const store=Tags.createStore(memory());store.add(first,'已学会');
 assert.deepEqual(store.get(next),['已学会']);assert.deepEqual(store.get(different),[]);
 assert.notEqual(Tags.keyFor(skill),Tags.keyFor(other));
});
test('a failed save is reported and leaves previously saved tags unchanged',()=>{
 const storage=memory(),store=Tags.createStore(storage);store.add(skill,'保留');
 storage.setItem=()=>{throw new Error('QuotaExceededError')};
 assert.equal(store.add(skill,'不能保存').reason,'storage');
 assert.deepEqual(store.get(skill),['保留']);
 assert.equal(store.remove(skill,'保留').reason,'storage');
 assert.deepEqual(Tags.createStore(storage).get(skill),['保留']);
});
test('malformed stored data is not overwritten',()=>{
 for(const raw of ['{bad json',JSON.stringify({version:1,entries:{x:['1','2','3','4','5','6']}})]){
  const storage=memory();storage.setItem(Tags.STORAGE_KEY,raw);
  const store=Tags.createStore(storage);
  assert.equal(store.add(skill,'新标签').reason,'storage');assert.equal(storage.getItem(Tags.STORAGE_KEY),raw);
 }
});
test('another page updates are merged before writing and returned arrays cannot mutate data',()=>{
 const storage=memory(),first=Tags.createStore(storage),second=Tags.createStore(storage);
 first.add(skill,'甲');second.add(other,'乙');second.add(skill,'丙');first.reload();
 assert.deepEqual(first.get(skill),['甲','丙']);assert.deepEqual(first.get(other),['乙']);
 first.get(skill).push('不应保存');assert.deepEqual(first.get(skill),['甲','丙']);
});
