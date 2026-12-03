import test from 'node:test';
import assert from 'node:assert/strict';
import {createActivePeriodObserver,prepareActivePeriodStates,chargeActivePeriodTime,snapshotActivePeriods} from '../src/simulation/ActivePeriodObserver.js';
import {createEventChainObserver,observeEventChains,snapshotEventChains} from '../src/simulation/EventChainObserver.js';
import {simulateBatch} from '../src/simulation/SimulationBatch.js';
import {scenarioEvidenceInput} from './helpers/ScenarioEvidenceFixture.js';
const tick=(observer,second,states,seconds=1)=>{prepareActivePeriodStates(observer,Object.entries(states).map(([id,state])=>({id,state})),second);chargeActivePeriodTime(observer,second,seconds);};
const row=(snapshot,id)=>snapshot.machines.find(m=>m.equipmentId===id);
function partitions(snapshot){assert.equal(snapshot.soleSeconds+snapshot.tiedSeconds+snapshot.noActiveSeconds,snapshot.observedSeconds);for(const m of snapshot.machines)assert.equal(m.activeSeconds+m.waitingSeconds+m.excludedSeconds+m.unknownSeconds,m.observedSeconds);}

test('online elapsed periods identify a change of restriction without choosing a longer local downtime',()=>{
 const o=createActivePeriodObserver();tick(o,0,{A:'RUNNING',B:'STARVED'});tick(o,1,{A:'RUNNING',B:'RUNNING'});tick(o,2,{A:'BLOCKED',B:'RUNNING'});tick(o,3,{A:'RUNNING',B:'RUNNING'});
 const s=snapshotActivePeriods(o);assert.deepEqual(s.current.equipmentIds,['B']);assert.equal(row(s,'A').soleIndicatorSeconds,2);assert.equal(row(s,'B').soleIndicatorSeconds,2);assert.equal(s.soleLeaderChanges,1);assert.equal(s.indicatorTransitions,1);assert.equal(row(s,'B').longestActiveSeconds,3);partitions(s);
});
test('own repairs and productive transitions preserve an active period and are not counted as availability',()=>{
 const o=createActivePeriodObserver();tick(o,0,{A:'RUNNING',B:'STARVED'});tick(o,1,{A:'FAILURE',B:'RUNNING'});tick(o,2,{A:'MICRO_STOP',B:'RUNNING'});tick(o,3,{A:'STARTING',B:'RUNNING'});tick(o,4,{A:'RAMPING_UP',B:'RUNNING'});tick(o,5,{A:'BACKUP_STOPPING',B:'RUNNING'});
 const s=snapshotActivePeriods(o);assert.equal(row(s,'A').activePeriods,1);assert.equal(row(s,'A').activeSeconds,6);assert.equal(row(s,'A').processingSeconds,4);assert.equal(row(s,'A').repairSeconds,2);assert.equal(row(s,'A').longestActiveSeconds,6);assert.equal(row(s,'A').soleIndicatorSeconds,6);assert.equal(row(s,'B').soleIndicatorSeconds,0);partitions(s);
});
test('equal periods remain tied and their nonadditive memberships do not duplicate the global clock',()=>{
 const o=createActivePeriodObserver();tick(o,0,{A:'RUNNING',B:'FAILURE'},2);tick(o,2,{A:'RUNNING',B:'RUNNING'},2);tick(o,4,{A:'BACKUP_STOP',B:'STARVED'});
 const s=snapshotActivePeriods(o);assert.equal(s.tiedSeconds,4);assert.equal(s.noActiveSeconds,1);assert.equal(s.soleSeconds,0);assert.equal(row(s,'A').tiedIndicatorSeconds,4);assert.equal(row(s,'B').tiedIndicatorSeconds,4);assert.equal(s.current.kind,'NONE');assert.equal(s.current.elapsedActiveSeconds,0);partitions(s);
});
test('scheduled and administrative stops are excluded while unknown states retain incomplete coverage',()=>{
 const o=createActivePeriodObserver();tick(o,0,{A:'PLANNED_STOP',B:'EMERGENCY_STOP'});tick(o,1,{A:'PAUSED',B:'STOPPED'});tick(o,2,{A:'READY',B:'IDLE'});tick(o,3,{A:'UNRECOGNIZED',B:'RUNNING'});
 const s=snapshotActivePeriods(o);assert.equal(s.coverage.complete,false);assert.equal(s.coverage.unknownStateMachineSeconds,1);assert.equal(row(s,'A').excludedSeconds,2);assert.equal(row(s,'A').waitingSeconds,1);assert.equal(row(s,'B').soleIndicatorSeconds,1);assert.equal(s.noActiveSeconds,3);partitions(s);
});
test('mid-run snapshots flush once and remain isolated while cached states continue',()=>{
 const o=createActivePeriodObserver();tick(o,0,{A:'RUNNING',B:'STARVED'});tick(o,1,{A:'RUNNING',B:'STARVED'});
 const saved=snapshotActivePeriods(o);assert.equal(saved.observedSeconds,2);assert.equal(row(saved,'A').soleIndicatorSeconds,2);assert.deepEqual(snapshotActivePeriods(o),saved);
 tick(o,2,{A:'RUNNING',B:'STARVED'});const after=snapshotActivePeriods(o);assert.equal(row(after,'A').soleIndicatorSeconds,3);assert.equal(row(saved,'A').soleIndicatorSeconds,2);saved.current.equipmentIds.push('mutated');saved.machines[0].activeSeconds=999;assert.equal(row(snapshotActivePeriods(o),'A').activeSeconds,3);assert(!snapshotActivePeriods(o).current.equipmentIds.includes('mutated'));partitions(after);
});
test('missing equipment and time gaps break active continuity rather than inventing elapsed exposure',()=>{
 const o=createActivePeriodObserver();tick(o,0,{A:'RUNNING',B:'STARVED'});tick(o,1,{B:'RUNNING'});tick(o,2,{A:'RUNNING',B:'RUNNING'});tick(o,10,{A:'RUNNING',B:'RUNNING'});
 const s=snapshotActivePeriods(o);assert.equal(s.observedSeconds,4);assert.equal(row(s,'A').missingSeconds,1);assert.equal(row(s,'A').activePeriods,3);assert.equal(row(s,'A').longestActiveSeconds,1);assert.equal(s.coverage.discontinuities,1);assert.equal(s.coverage.complete,false);assert.equal(s.current.kind,'TIED');partitions(s);
});
test('causal and dynamic clocks stay separate through the causal observer cache and snapshot limit',()=>{
 const o=createEventChainObserver('R',{historyLimit:1,incidentLimit:1});
 for(let t=0;t<10;t++)observeEventChains(o,{second:t,tickSeconds:1,machines:[{id:'A',state:'FAILURE'},{id:'R',state:'STARVED'}],zones:[{id:'belt',equipmentId:'belt',upstreamId:'A',downstreamId:'R',emptyGate:true}]});
 const s=snapshotEventChains(o);assert.equal(s.referenceLossSeconds,10);assert.equal(s.lossGroups.reduce((sum,g)=>sum+g.seconds,0),10);assert.equal(s.dynamicBottlenecks.observedSeconds,10);assert.equal(row(s.dynamicBottlenecks,'A').soleIndicatorSeconds,10);assert.equal(row(s.dynamicBottlenecks,'R').activeSeconds,0);partitions(s.dynamicBottlenecks);
});
test('physical batch results and random streams remain identical with auxiliary observation',async()=>{
 const sim=scenarioEvidenceInput(),input={case:sim,run:sim.dynamicConfig};
 const on=await simulateBatch(input,{summaryOnly:true}),off=await simulateBatch({...input,run:{...input.run,eventChainObservation:false}},{summaryOnly:true});
 assert(on.ok&&off.ok);assert.deepEqual(on.result.summary,off.result.summary);assert.deepEqual(on.result.equipmentMetrics,off.result.equipmentMetrics);
 for(const r of on.result.batch.rows){const d=r.eventChains.dynamicBottlenecks;assert.equal(d.schema,'ONLINE_ACTIVE_PERIODS_V1');assert.equal(d.observedSeconds,r.eventChains.observedSeconds);assert(d.coverage.complete);partitions(d);}
});
