import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const runtime={window:{}};
vm.runInNewContext(fs.readFileSync('apps-script/SimulationEngine.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1],runtime);
const shell=fs.readFileSync('apps-script/MinimalMode.html','utf8');
const decide=new Function('STScenarioSearch',shell.slice(shell.indexOf('  function investmentCounts('),shell.indexOf('  async function runPortfolio('))+'return recommendInvestment;')(runtime.window.STScenarioSearch);
function candidate(tier,values,id='machine',offset=0){
  const groups=[{tier,changes:[{equipmentId:id,path:'speed'},{equipmentId:id,path:'delay'}]}];
  const roundMetrics=values.map((oee,i)=>({oee,throughput:oee,seed:i+offset}));
  return {groups,candidate:{roundMetrics,oee:values.reduce((a,b)=>a+b)/values.length}};
}
test('select the least investment within the paired margin of the absolute maximum',()=>{
  const high=candidate('HIGH',[70,72,74]),medium=candidate('MEDIUM',[69.85,71.85,73.85]),zero=candidate('ZERO',[69.7,71.7,73.7]);
  const decision=decide([zero,medium,high],.2,.95);
  assert.equal(decision.maximum,high);assert.equal(decision.selected,medium);
  assert.equal(decide([high,medium,zero],.4,.95).selected,zero);
});
test('uncertainty, unmatched seeds and rejection prevent substitution',()=>{
  const high=candidate('HIGH',[70,70,70]),zero=candidate('ZERO',[69,71,69.9]);
  assert.equal(decide([zero,high],.2,.95).selected,high);
  assert.equal(decide([candidate('ZERO',[69.9,69.9,69.9],'machine',8),high],.2,.95).selected,high);
  zero.rejectionReason='OVERFLOW_REGRESSION';assert.equal(decide([zero],.2,.95),null);
});
test('count replacements by equipment before comparing supporting adjustments',()=>{
  const one=candidate('HIGH',[65,65,65]),two=candidate('HIGH',[65.1,65.1,65.1]);
  two.groups.push(...candidate('HIGH',[65],'second').groups);
  one.groups.push(...candidate('MEDIUM',[65],'belt').groups);
  assert.equal(decide([one,two],.2,.95).selected,one);
});
