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
