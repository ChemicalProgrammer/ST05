import test from 'node:test';
import assert from 'node:assert/strict';
import {scenarioControlDiagnostics} from '../src/analysis/ScenarioSearch.js';

function diagnosis(observers){
  const rows=observers.map(observer=>({conveyorResults:[{id:'zone',ownerEquipmentId:'belt',observer}]}));
  return scenarioControlDiagnostics({summary:{},durationSeconds:600,batch:{rows,rounds:rows.length},accumulationZoneMetrics:{zone:{id:'zone',ownerEquipmentId:'belt'}}}).zones[0];
}
test('observer hypotheses use matched round means and retain measured zeros',()=>{
  const observation=n=>({version:1,emptyWithinFiveSecondsOfFlow:n,reblockedBeforeOneUnit:0,backupCommandsWithOverflow:0,full:{count:0},backupStop:{totalSeconds:60},emptyFeed:{totalSeconds:0}});
  const zone=diagnosis([observation(3),observation(1)]);
  assert.equal(zone.observedRounds,2);
  assert.equal(zone.signals.find(s=>s.field==='earlyEmpty').kind,'PRIME');
  assert.equal(zone.observedValues.earlyEmpty,2);
  assert.equal(zone.observedValues.starved,0);
  assert.equal(zone.observedValues.blocked,1);
  assert(!zone.signals.some(s=>s.field==='reblock'));
});
test('missing observation coverage stays unknown',()=>{
  const zone=diagnosis([{version:1,emptyWithinFiveSecondsOfFlow:5},undefined]);
  assert.equal(zone.observedRounds,0);
  assert.equal(zone.observedValues.earlyEmpty,undefined);
  assert.equal(zone.observedValues.starved,undefined);
});

test('High CAPEX uses each machine’s own targets and pooled failure exposure',()=>{
  const equipment=['A','B','C'].map((id,i)=>({id,name:id,type:'FILLER',noiseProfile:{reliability:{mtbfMinutes:30,mttrMinutes:3}},
    characteristics:{reliabilityTargets:{mtbfTargetMinutes:i===0?40:20,mttrTargetMinutes:i===1?2:4}}}));
  const stats=n=>Object.fromEntries(Object.entries({failureCount:n,failureSeconds:n*180,reliabilityExposureSeconds:3600}).map(([k,mean])=>[k,{mean}]));
  const result={durationSeconds:4500,summary:{},batch:{rounds:2,equipmentStatistics:{A:stats(2),B:stats(2),C:stats(0)}}};
  const report=scenarioControlDiagnostics(result,equipment);
  assert.deepEqual(report.machines.map(m=>m.reliability.quadrant),['IMPROVE_MTBF','IMPROVE_MTTR',null]);
  assert.equal(report.machines[0].reliability.failures,4);
  assert.equal(report.machines[0].reliability.exposureHours,2);
  assert.equal(report.machines[2].reliability.observedMttrMinutes,null);
  assert.deepEqual(report.recommendations.map(r=>[r.equipmentId,r.kind]),[['A','MTBF'],['B','MTTR']]);
});
