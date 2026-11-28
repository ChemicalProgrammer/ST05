import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const client=readFileSync(new URL('../apps-script/ScenarioExplorer.html',import.meta.url),'utf8');
const code=client.slice(client.indexOf('  function compactComparison('),client.indexOf('  function compactDifference('));
const [pair,observe,notice]=new Function(code+'return [compactComparison,observedOeePair,observedOeeNotice]')();

test('small measured gains stay visible with their evaluation stage',()=>{
  const baseline={oee:60,overflowUnits:2};
  const item=(oee,overflowUnits)=>({changes:[{path:'length'}],result:{oee,overflowUnits}});
  const observedScenario=observe(baseline,[item(60,2),item(60.0001,2),item(61,3)]);
  assert.equal(pair({observedScenario}).candidate.oee,60.0001);
  assert.match(notice({observedScenario},true),/Exploración preliminar.*<0.001 pp/);
  assert.equal(observe(baseline,[item(60,2)]),null);
});
test('original-run comparison preserves the independent validation outcome',()=>{
  const baseline={oee:61.4848};
  const independentCheck={baseline,candidate:{oee:62.2424},passed:false};
  const entry={independentCheck,originalVerification:{baseline:{oee:63.72},candidate:{oee:64},passed:true}};
  assert.equal(pair(entry).verified,false);
  assert.equal(pair(entry).baseline.oee,63.72);
  assert.match(notice({independentCheck},true),/Confirmación independiente.*\+0.758 pp/);
});
