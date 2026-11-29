import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const read=name=>readFileSync(new URL('../apps-script/'+name+'.html',import.meta.url),'utf8');
const runtime={window:{}};
runInNewContext(read('SimulationEngine').match(/<script>([\s\S]*?)<\/script>/)[1],runtime);
const explorer=read('ScenarioExplorer');
const helper=explorer.slice(explorer.indexOf('  function observerDesigns('),explorer.indexOf('  function unitLabel('));
const search={zeroOFAT:()=>({groups:[]})};
const makeDesigns=new Function('STScenarioDOE','STScenarioSearch',helper+'return observerDesigns;')(runtime.window.STScenarioDOE,search);
const length='processData.geometry.lactMm';
const packs=['A','B'].map(equipmentId=>({changes:[{equipmentId,path:length,before:1000,after:2000}]}));

test('only a recommended conveyor length enters the Medium factorial',()=>{
  const targets=[{equipmentId:'B',kind:'LENGTH',path:length}];
  const studies=makeDesigns({},'MEDIUM',targets,packs,[],0.8,8);
  assert.ok(studies.length);
  for(const {design} of studies){
    assert.equal(design.designPoints.length,2);
    assert.equal(design.designPoints[0].changes.length,0);
    const [change]=design.designPoints[1].changes;
    assert.equal(change.equipmentId,'B');
    assert.equal(change.path,length);
  }
});

test('no observer targets means no experiments in either tier',()=>{
  for(const tier of ['ZERO','MEDIUM'])assert.equal(makeDesigns({},tier,[],packs,[],1,8).length,0);
});

test('a normal passage reaching the block delay opens operational and capacity studies on that conveyor',()=>{
  const equipment=[{id:'belt',type:'CONVEYOR',processData:{accumulation:{speedMode:'MANUAL',conveyorSpeedMmPerSecond:100,blockedTimeDelaySeconds:.5}}},{id:'packer',type:'PACKER'}];
  const observer={version:1,full:{count:1},backupStop:{totalSeconds:120},emptyFeed:{totalSeconds:5}};
  const result={durationSeconds:600,summary:{},equipmentMetrics:{packer:{startRampCount:30,outputCount:50}},accumulationZoneMetrics:{zone:{id:'zone',ownerEquipmentId:'belt',downstreamControlEquipmentId:'packer',productLengthMm:60,conveyorSpeedMmPerSecond:100,observer}}};
  const targets=runtime.window.STScenarioSearch.controlDiagnostics(result,equipment).recommendations;
  const kinds=tier=>targets.filter(r=>r.tier===tier).map(r=>r.kind);
  for(const kind of ['BACKUP_DELAY','SPEED','BACKUP_POSITION'])assert.ok(kinds('ZERO').includes(kind));
  assert.deepEqual([...kinds('MEDIUM')].sort(),['BACKUP_POSITION','LENGTH']);
  assert.ok(targets.every(r=>r.equipmentId==='belt'&&r.evidence.length));
});

test('progress passes through orange and yellow and errors retain red',()=>{
  const start=explorer.indexOf('    function progressColor(');
  const end=explorer.indexOf('    function createProgressCapsule(',start);
  const color=new Function(explorer.slice(start,end)+'return progressColor;')();
  assert.deepEqual([0,33,66,100].map(p=>color(p,'Running').hue),[0,25,49,139]);
  assert.equal(color(80,'Interrupted').hue,0);
});

test('plant length limits constrain every proposed level and preserve the installed reference',()=>{
  const range={min:1500,max:1550};
  const source={equipment:[{id:'B',characteristics:{plantLimits:{[length]:range}}}]};
  const targets=[{equipmentId:'B',kind:'LENGTH',path:length}];
  const studies=makeDesigns(source,'MEDIUM',targets,packs,[],1,12);
  const values=studies.flatMap(s=>s.design.designPoints.flatMap(point=>point.changes.map(c=>c.after)));
  assert.ok(values.length);
  assert.ok(values.every(value=>value>=1500&&value<=1550));
  assert.ok(studies.every(s=>s.design.designPoints[0].changes.length===0));
  range.max=1000;
  assert.equal(makeDesigns(source,'MEDIUM',targets,packs,[],1,12).length,0);
});
