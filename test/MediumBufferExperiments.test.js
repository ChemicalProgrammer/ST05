import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const client=readFileSync(new URL('../apps-script/ScenarioExplorer.html',import.meta.url),'utf8');
const helper=client.slice(client.indexOf('  function bufferExperiments('),client.indexOf('  function unitLabel('));
const plan=new Function(helper+'return bufferExperiments;')();
const length='processData.geometry.lactMm',sensor='processData.accumulation.backupSensorPositionMm';
function pack(equipmentId){
  return {changes:[[length,10000,39876],[sensor,null,1083]].map(([path,before,after])=>({
    equipmentId,path,before,after,originTier:'MEDIUM',interventionType:'ACCUMULATION',
    packageId:'ACCUMULATION:'+equipmentId,packagePaths:[length,sensor]
  }))};
}
test('buffer screening covers lengths and sensors, with separate installed-length controls',()=>{
  const source=pack('A'),saved=JSON.stringify(source),trials=plan([source],48);
  const extensions=trials.filter(t=>!t.control),controls=trials.filter(t=>t.control);
  assert.deepEqual(new Set(extensions.flatMap(t=>t.changes.filter(c=>c.path===length).map(c=>c.after))),new Set([12500,15000,20000,39876]));
  assert.equal(controls.length,1);assert.equal(controls[0].changes[0].originTier,'ZERO');
  assert(extensions.some(t=>t.changes.length===1));
  assert(extensions.some(t=>t.changes.some(c=>c.path===sensor&&c.after!==1083)));
  for(const t of extensions)for(const c of t.changes)assert.deepEqual(c.packagePaths,t.changes.map(x=>x.path));
  assert.equal(JSON.stringify(source),saved);
});
test('candidate budget is shared across sites and duplicate levels are skipped',()=>{
  const sites=['A','B','C'].map(pack);
  assert.deepEqual(plan(sites,5).map(t=>t.changes[0].equipmentId),['A','B','C','A','B']);
  sites[0].changes[0].after=10001;
  const keys=plan(sites.slice(0,1),48).map(t=>JSON.stringify(t.changes.map(c=>[c.path,c.after])));
  assert.equal(keys.length,new Set(keys).size);
});

test('successive search attempts change actual extension targets within the engineering envelope',()=>{
  const site=pack('A'),limit=48;
  const attempts=[1,.79,.58].map(scale=>plan([site],limit,scale));
  function keys(trials){return new Set(trials.map(t=>JSON.stringify(t.changes.map(c=>[c.path,c.after]))));}
  for(let i=1;i<attempts.length;i++){
    const previous=keys(attempts[i-1]);
    assert([...keys(attempts[i])].some(k=>!previous.has(k)));
    for(const trial of attempts[i])for(const change of trial.changes){
      if(change.path===length)assert(change.after>10000&&change.after<=39876);
    }
  }
});

test('restarts retain an early doubled-length trial when feasible',()=>{
  const sites=['A','B','C'].map(pack);
  for(const scale of [1,.58]){
    const trials=plan(sites,9,scale);
    for(const site of sites)assert(trials.some(t=>t.changes.length===1&&t.changes[0].equipmentId===site.changes[0].equipmentId&&t.changes[0].after===20000));
  }
});
test('length refinement brackets the best safe measured level and respects its budget',()=>{
  const refine=new Function(helper+'return refineBufferExperiments;')();
  const site=pack('A'),history=plan([site],48).filter(t=>!t.control&&t.changes.length===1).map(t=>({...t,result:{throughput:t.changes[0].after===15000?12:10,overflowUnits:0}}));
  history.find(t=>t.changes[0].after===20000).result={throughput:20,overflowUnits:1};
  const trials=refine([site],history,{overflowUnits:0},2);
  assert.deepEqual(trials.map(t=>t.changes[0].after),[13750,27438]);
  assert.equal(refine([site],history,{overflowUnits:0},1).length,1);
});

test('diagnostic length is tested within the engineering envelope',()=>{
  const trials=plan([pack('A')],48,1,[{id:'A',suggestedExtraMm:3111}]);
  assert(trials.some(t=>t.changes.length===1&&t.changes[0].after===13111));
});
test('diagnosis uses complete rounds and pools episode lengths before sizing',()=>{
  const fn=client.slice(client.indexOf('  function summarizeConveyorLoss('),client.indexOf('  function metric(result)'));
  const summarize=new Function(fn+'return summarizeConveyorLoss')();
  const row=(episodes,mm)=>({conveyorResults:[{ownerEquipmentId:'A',conveyorLoss:{backupSeconds:12,emptySeconds:0,backupEpisodes:episodes,emptyEpisodes:0,backupShortfallMm:mm,emptyShortfallMm:0}}]});
  const sample=[row(1,300),row(3,100)];
  assert.equal(summarize({batch:{rows:sample}})[0].suggestedExtraMm,100);
  assert.equal(summarize({batch:{rows:[...sample,{}]}}),null);
});
