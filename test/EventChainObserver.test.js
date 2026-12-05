import test from 'node:test';
import assert from 'node:assert/strict';
import {createEventChainObserver,observeEventChains,snapshotEventChains} from '../src/simulation/EventChainObserver.js';
import {prioritizeScenarioLosses} from '../src/analysis/ScenarioOptimization.js';
import {scenarioControlDiagnostics} from '../src/analysis/ScenarioSearch.js';
import {simulateBatch} from '../src/simulation/SimulationBatch.js';
import {scenarioEvidenceInput} from './helpers/ScenarioEvidenceFixture.js';
const step=(o,second,states,edges=[])=>observeEventChains(o,{second,tickSeconds:1,machines:Object.entries(states).map(([id,state])=>({id,state})),zones:edges});
const belt=(up,down,id='belt')=>({id,equipmentId:id,upstreamId:up,downstreamId:down,emptyGate:true,blockedGate:false});
test('short origin outranks longer symptoms; residual effect, separate interruptions and snapshot do not double count',()=>{
 const o=createEventChainObserver('R');
 step(o,0,{A:'FAILURE',R:'STARVED'},[belt('A','R')]);
 step(o,1,{A:'RUNNING',R:'STARVED'},[belt('A','R')]);
 step(o,2,{A:'RUNNING',R:'STARVED'},[belt('A','R')]);
 step(o,3,{A:'RUNNING',R:'RUNNING'},[belt('A','R')]);
 step(o,4,{A:'RUNNING',R:'STARVED'},[belt('A','R')]);
 const s=snapshotEventChains(o);assert.equal(s.referenceLossSeconds,4);assert.equal(s.roots[0].originSeconds,1);assert.equal(s.buckets[0].seconds,3);assert.equal(s.buckets[0].continuedSeconds,2);assert.equal(s.buckets[1].key,'UNRESOLVED');assert.equal(s.buckets[1].seconds,1);
 s.history[0].endSecond=900;assert.notEqual(snapshotEventChains(o).history[0].endSecond,900);
 const p=prioritizeScenarioLosses({referenceId:'R',equipment:[]},{rounds:1,eventChainRounds:[snapshotEventChains(o)],zones:[{equipmentId:'belt',upstreamId:'A',downstreamId:'R'}],recommendations:[{equipmentId:'belt',tier:'ZERO',path:'sensor'}]});
 assert(p.causalComplete);assert.equal(p.totalSeconds,4);assert.equal(p.chains[0].equipmentId,'A');assert.equal(p.recommendations[0].lossPriority,4);assert.equal(p.chains.reduce((n,r)=>n+r.seconds,0),4);
});
test('concurrent connected origins remain ambiguous and reference loss is counted once',()=>{
 const o=createEventChainObserver('R');step(o,0,{A:'FAILURE',B:'MICRO_STOP',R:'STARVED'},[belt('A','R','a'),belt('B','R','b')]);
 const s=snapshotEventChains(o);assert.equal(s.referenceLossSeconds,1);assert.equal(s.buckets[0].key,'COMPETING_ORIGINS');assert.equal(s.buckets[0].origins.length,2);assert(s.roots.every(r=>r.referenceSeconds===0));
 const p=prioritizeScenarioLosses({referenceId:'R',equipment:[]},{rounds:1,eventChainRounds:[s],recommendations:[{equipmentId:'A',tier:'HIGH'},{equipmentId:'B',tier:'HIGH'}]});assert(p.recommendations.every(r=>r.lossPriority===1));assert.equal(p.totalSeconds,1);
});
test('absence of an active gate never implies propagation and history cap preserves all accounting',()=>{
 const o=createEventChainObserver('R',{historyLimit:1});
 for(let t=0;t<8;t++)step(o,t,{A:'FAILURE',R:t%2?'RUNNING':'STARVED'},[{...belt('A','R'),emptyGate:false}]);
 const s=snapshotEventChains(o);assert.equal(s.roots[0].originSeconds,8);assert.equal(s.referenceLossSeconds,4);assert.equal(s.buckets[0].key,'UNRESOLVED');assert.equal(s.history.length,1);assert.equal(s.history[0].endSecond,1);assert(s.historyTruncated);
});
test('buffered interruption with running reference has zero attributed reference loss',()=>{
 const o=createEventChainObserver('R');step(o,0,{A:'FAILURE',R:'RUNNING'},[belt('A','R')]);assert.equal(snapshotEventChains(o).referenceLossSeconds,0);assert.equal(snapshotEventChains(o).roots[0].referenceSeconds,0);
});
test('batch summary retains all round evidence; passive observer preserves numerical output',async()=>{
 const sim=scenarioEvidenceInput(),input={case:sim,run:sim.dynamicConfig};
 const on=await simulateBatch(input,{summaryOnly:true}),off=await simulateBatch({...input,run:{...input.run,eventChainObservation:false}},{summaryOnly:true});
 assert(on.ok&&off.ok);assert.deepEqual(on.result.summary,off.result.summary);assert.deepEqual(on.result.equipmentMetrics,off.result.equipmentMetrics);
 assert(on.result.batch.rows.every(r=>r.eventChains?.schema==='LINE_EVENT_CHAINS_V1'));assert(off.result.batch.rows.every(r=>!r.eventChains));
 for(const row of on.result.batch.rows){
  const chains=row.eventChains,states=row.equipmentMetrics[chains.referenceId].stateAccounting.stateSeconds;
  const clock=['FAILURE','MICRO_STOP','STARVED','WAITING_FOR_PRIME','BLOCKED','BACKUP_STOP'].reduce((sum,state)=>sum+(states[state]||0),0);
  assert.equal(chains.referenceLossSeconds,clock);assert.equal(chains.lossGroups.reduce((sum,g)=>sum+g.seconds,0),clock);
  for(const e of sim.equipment.filter(e=>e.type!=='CONVEYOR'))assert.equal(chains.catalogObservations.filter(v=>v.equipmentId===e.id&&v.catalogId==='F01').reduce((sum,v)=>sum+v.seconds,0),row.equipmentMetrics[e.id].failureSeconds);
 }
 const controls=scenarioControlDiagnostics(on.result,sim.equipment,sim.dynamicConfig),p=prioritizeScenarioLosses({referenceId:'reference',equipment:[]},controls);assert(p.causalComplete);assert.equal(p.observedRounds,3);
 controls.eventChainRounds[1]=null;assert.equal(prioritizeScenarioLosses({referenceId:'reference',equipment:[]},controls).causalComplete,false);
});
test('planned reference stops are not included in production-loss Pareto',()=>{
 const o=createEventChainObserver('R');step(o,0,{A:'PLANNED_STOP',R:'PLANNED_STOP'},[belt('A','R')]);assert.equal(snapshotEventChains(o).referenceLossSeconds,0);
});
test('backward blocking chain follows connected full gates, including intermediate machines',()=>{
 const o=createEventChainObserver('R'),links=[{...belt('R','M','rm'),blockedGate:true,emptyGate:false},{...belt('M','D','md'),blockedGate:true,emptyGate:false}];
 step(o,0,{R:'BACKUP_STOP',M:'BLOCKED',D:'FAILURE'},links);step(o,1,{R:'BACKUP_STOP',M:'BLOCKED',D:'FAILURE'},links);
 const s=snapshotEventChains(o);assert.equal(s.buckets[0].equipmentId,'D');assert.equal(s.buckets[0].seconds,2);assert.equal(s.buckets[0].continuedSeconds,0);assert.equal(s.buckets[0].links.length,2);
 s.buckets[0].links[0].from='mutated';assert.notEqual(snapshotEventChains(o).buckets[0].links[0].from,'mutated');
});
test('origin duration averages all rounds, including interruptions with no transmitted reference loss',()=>{
 const first=createEventChainObserver('R'),second=createEventChainObserver('R');step(first,0,{A:'FAILURE',R:'STARVED'},[belt('A','R')]);
 step(second,0,{A:'FAILURE',R:'RUNNING'},[belt('A','R')]);step(second,1,{A:'FAILURE',R:'RUNNING'},[belt('A','R')]);
 const p=prioritizeScenarioLosses({referenceId:'R',equipment:[]},{rounds:2,eventChainRounds:[snapshotEventChains(first),snapshotEventChains(second)]});assert.equal(p.chains[0].originSeconds,1.5);assert.equal(p.chains[0].seconds,.5);
});
test('Back-up cascades through two conveyors and closes only when the last upstream machine recovers',()=>{
 const o=createEventChainObserver('A');
 function tick(s){
   const zone=(id,up,down,start,end)=>({...belt(up,down,id),sensorOccupied:s>=start&&s<end,
     backupCommand:s>=start+1&&s<end+1,emptyGate:false});
   step(o,s,{A:s>=5&&s<10?'BACKUP_STOP':'RUNNING',B:s>=2&&s<7?'BACKUP_STOP':'RUNNING',C:'RUNNING',unrelated:'STOPPED'},
     [zone('AB','A','B',3,8),zone('BC','B','C',0,6)]);
 }
 for(let s=0;s<10;s++)tick(s);
 const group=()=>snapshotEventChains(o).episodeTimeline.groups.find(g=>g.events[0].equipmentId==='BC');
 assert.equal(group().endSecond,null);
 tick(10);
 const g=group();
 assert.deepEqual(g.events.map(e=>[e.equipmentId,e.catalogId,e.startSecond,e.endSecond]),[
   ['BC','F21',0,6],['BC','F22',1,7],['B','F06',2,7],['AB','F21',3,8],['AB','F22',4,9],['A','F06',5,10]
 ]);
 assert.deepEqual(g.events.map(e=>e.parentId),[null,...g.events.slice(0,-1).map(e=>e.id)]);
 assert.equal(g.endSecond,10);assert.equal(g.durationSeconds,10);
 assert.deepEqual(g.events.map(e=>e.durationSeconds),[6,6,5,5,5,5]);
 tick(11);
 assert.deepEqual(group(),g);
});
