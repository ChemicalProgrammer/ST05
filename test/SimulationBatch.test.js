import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {simulateLine,simulateLineAsync} from '../src/simulation/LineSimulationEngine.js';
import {simulateBatch,summarizeReplications} from '../src/simulation/SimulationBatch.js';
function input(){const ctx=vm.createContext({});vm.runInContext(fs.readFileSync('apps-script/DemoCaseFactory.gs','utf8'),ctx);return {case:JSON.parse(JSON.stringify(ctx.createDemoCaseRequest_())),run:{durationSeconds:600,tickSeconds:.25,sampleEverySeconds:1,seed:17,commands:[]}};}
test('async ticks and shift boundaries preserve the single-run physical result',async()=>{
 const data=input(),single=simulateLine(data);const asyncResult=await simulateLineAsync({...data,run:{...data.run,shiftSeconds:200}},{detail:true});
 assert.deepEqual(asyncResult.result.summary,single.result.summary);assert.deepEqual(asyncResult.result.equipmentMetrics,single.result.equipmentMetrics);
 assert.equal(asyncResult.result.shifts.length,3);
 for(const [shiftKey,summaryKey] of [['outputCount','outputCount'],['starvedSeconds','totalStarvedSeconds'],['failureSeconds','totalFailureSeconds']])assert(Math.abs(asyncResult.result.shifts.reduce((n,s)=>n+s[shiftKey],0)-single.result.summary[summaryKey])<.001);
});
test('batch statistics match independent seeded runs and retain bounded replays for later rounds',async()=>{
 const data=input();data.run.rounds=3;const batch=await simulateBatch(data);
 const outputs=[17,18,19].map(seed=>simulateLine({...data,run:{...data.run,seed}}).result.summary.outputCount);
 assert.deepEqual(batch.result.batch.statistics.outputCount,summarizeReplications(outputs));
 assert.deepEqual(batch.result.batch.rows.map(r=>r.seed),[17,18,19]);assert.equal(batch.result.samples.length,601);
 assert.deepEqual(batch.result.batch.replays.map(r=>r.seed),[18,19]);assert(batch.result.batch.replays.every(r=>r.samples.length<=121&&r.samples[0].virtualSecond===0&&r.samples.at(-1).virtualSecond===600));
 assert(batch.result.batch.rows.every(r=>!r.samples&&!r.events));assert.equal(batch.result.batch.equipmentStatistics[data.case.equipment[0].id].outputCount.n,3);
});
test('scheduled events affect every seed and the first replay keeps its requested frames',async()=>{
 const data=input();data.run={...data.run,rounds:2,commands:[{atVirtualSecond:0,equipmentId:data.case.equipment[0].id,action:'STOP'}]};
 const batch=await simulateBatch(data);
 assert.equal(batch.result.samples.length,601);assert.equal(batch.result.batch.replays.length,1);
 for(const row of batch.result.batch.rows)assert.equal(row.summary.outputCount,0);
 assert.equal(batch.result.batch.replays[0].samples.at(-1).outputCount,0);
});
test('batch cancellation and invalid limits never return partial success',async()=>{
 const data=input();await assert.rejects(simulateBatch({...data,run:{...data.run,rounds:101}}),/INVALID_BATCH_ROUNDS/);
 let cancel=false;await assert.rejects(simulateBatch(data,{progress:()=>{cancel=true;},cancelled:()=>cancel}),/BATCH_CANCELLED/);
 await assert.rejects(simulateLineAsync({...data,run:{...data.run,shiftSeconds:-1}}),/INVALID_SHIFT_DURATION/);
 assert.equal(summarizeReplications([2]).standardDeviation,null);
});
test('100 short replications record distinct reproducible seeds with bounded replay',async()=>{
 const data=input();data.run={...data.run,durationSeconds:2,rounds:100};const r=await simulateBatch(data);
 assert.equal(r.result.batch.rows.length,100);assert.equal(new Set(r.result.batch.rows.map(r=>r.seed)).size,100);
 assert(r.result.samples.length<=121);assert(r.result.events.length<=2000);
});
test('summary-only batches preserve every numerical output and omit replay and events',async()=>{
 const data=input();data.run={...data.run,durationSeconds:60,rounds:3};
 const full=await simulateBatch(data),compact=await simulateBatch(data,{summaryOnly:true});
 for(const key of ['summary','equipmentMetrics','accumulationZoneMetrics','shifts'])assert.deepEqual(compact.result[key],full.result[key]);
 for(const key of ['statistics','equipmentStatistics','rows'])assert.deepEqual(compact.result.batch[key],full.result.batch[key]);
 const zone=Object.values(full.result.accumulationZoneMetrics).find(zone=>Number.isFinite(zone.conveyorSpeedMmPerSecond));
 assert(zone);
 for(const row of compact.result.batch.rows){
   const conveyor=row.conveyorResults.find(item=>item.id===zone.id);
   assert.equal(conveyor.observer.version,1);
   assert.equal(conveyor.observer.backupStop.count,conveyor.conveyorLoss.backupEpisodes);
   assert.equal(conveyor.observer.emptyFeed.count,conveyor.conveyorLoss.emptyEpisodes);
   for(const key of ['backupStop','emptyFeed','full']){
     const episode=conveyor.observer[key];
     assert(episode.maxSeconds<=episode.totalSeconds+1e-8);
     assert(episode.totalSeconds<=data.run.durationSeconds+1e-8);
   }
   assert.equal(conveyor.movingPitchMm,zone.movingPitchMm);
   const metrics=(row.round===1?full.result:full.result.batch.replays[row.round-2]).accumulationZoneMetrics[zone.id];
   assert.equal(conveyor.averageInventoryUnits,metrics.averageInventoryUnits);
   assert.equal(conveyor.maximumInventoryUnits,metrics.maximumInventoryUnits);
 }
 assert.equal(compact.result.samples.length,0);assert.equal(compact.result.events.length,0);assert.equal(compact.result.batch.replays.length,0);
 let cancel=false;await assert.rejects(simulateBatch(data,{summaryOnly:true,cancelled:()=>cancel,progress:()=>cancel=true}),/BATCH_CANCELLED/);
});

test('round one is published while later rounds are running, without attaching premature batch statistics',async()=>{
 const data=input();data.run={...data.run,durationSeconds:10,rounds:3};let first,release;const gate=new Promise(resolve=>release=resolve),started=[];
 const pending=simulateBatch(data,{laterSummaryOnly:true,onFirstRound:result=>first=result,concurrency:2,runRound:async(input,options)=>{started.push(input.run.seed);await gate;return simulateLineAsync(input,options);}});
 for(let i=0;i<50&&!first;i++)await new Promise(resolve=>setTimeout(resolve,2));
 assert(first);assert.equal(first.batch,undefined);assert.deepEqual(started,[18,19]);release();const full=await pending;assert(full.ok);assert.equal(full.result.batch.rows.length,3);assert.equal(first.batch,undefined,'publishing the final batch never mutates the earlier round-one result');
 let calledFirst=false;const progress=[];const revised=await simulateBatch(data,{firstResult:first,laterSummaryOnly:true,progress:value=>progress.push(value),runRound:async(input,options)=>{if(input.run.seed===17)calledFirst=true;return simulateLineAsync(input,options);}});assert(!calledFirst);assert.deepEqual(revised.result.batch.statistics,full.result.batch.statistics);assert.equal(progress.at(-1),1);
 await assert.rejects(simulateBatch(data,{firstResult:{...first,seed:18}}),/BATCH_FIRST_RESULT_MISMATCH/);
});

test('batch concurrency includes the first worker round and serial mode starts one at a time',async()=>{
 const data=input();data.run={...data.run,durationSeconds:5,rounds:6};
 for(const concurrency of [1,3]){let active=0,peak=0;
 const actual=await simulateBatch(data,{summaryOnly:true,concurrency,runRound:async(input,options)=>{
  active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,2));
  try{return await simulateLineAsync(input,options);}finally{active--;}
 }});
 assert(actual.ok);assert.equal(peak,concurrency);
 }
});

test('effective runtime target uses gross speed loss and records actual calendar duration',async()=>{
 const data=input();data.run={...data.run,durationSeconds:600,effectiveRuntimeTargetSeconds:30,reliabilityEnabled:false,rounds:2};
 const response=await simulateBatch(data,{laterSummaryOnly:true});
 assert(response.ok,JSON.stringify(response.error));
 const first=response.result;
 assert.equal(first.effectiveRuntimeStop.status,'REACHED');
 assert(first.durationSeconds<600);
 assert(first.effectiveRuntimeStop.accumulatedSeconds>=30&&first.effectiveRuntimeStop.accumulatedSeconds<30.25);
 assert(Math.abs(first.summary.lineRunSeconds-first.summary.lineRateLossSeconds-first.effectiveRuntimeStop.accumulatedSeconds)<.001);
 assert.equal(first.samples.at(-1).virtualSecond,first.durationSeconds);
 assert.equal(first.samples.at(-1).effectiveRuntimeSeconds,first.effectiveRuntimeStop.accumulatedSeconds);
 assert.equal(first.samples.at(-1).runtimeLossSeconds,first.summary.lineRateLossSeconds);
 assert.equal(first.shifts.at(-1).durationSeconds,first.durationSeconds);
 for(const row of first.batch.rows){
   assert.equal(row.effectiveRuntimeStop.status,'REACHED');
   assert(row.durationSeconds<600);
 }
 const reused=await simulateBatch(data,{firstResult:first,laterSummaryOnly:true});
 assert.equal(reused.result.batch.rows[0].durationSeconds,first.durationSeconds);
 const stopped=simulateLine({...data,run:{...data.run,durationSeconds:60,commands:[{atVirtualSecond:0,equipmentId:data.case.equipment[0].id,action:'STOP'}]}});
 assert(stopped.ok);
 assert.equal(stopped.result.durationSeconds,60);
 assert.equal(stopped.result.effectiveRuntimeStop.status,'LIMIT_REACHED');
 assert.equal(stopped.result.effectiveRuntimeStop.accumulatedSeconds,0);
});

 test('Basic omits only the redundant representative replay, retaining all statistical rounds',async()=>{
 const data=input();data.run={...data.run,durationSeconds:10,rounds:3,calculationMode:'FAST'};
 const calls=[];const runner=async(input,options)=>{
   const seed=input.run.seed;calls.push(seed);options.progress?.(1);
   const outputCount=seed===17?0:seed===18?10:20;
   return {ok:true,result:{seed,durationSeconds:10,summary:{outputCount,lineOeePercent:outputCount},equipmentMetrics:{},samples:options.summaryOnly?[]:[{virtualSecond:10,outputCount}]}};
 };
 const normal=await simulateBatch(data,{workerFirstRound:true,laterSummaryOnly:true,runRound:runner});
 assert.equal(normal.result.batch.representativeRound,2);assert.equal(normal.result.batch.representativeReplay.round,2);assert.equal(calls.length,4);
 calls.length=0;
 const basic=await simulateBatch(data,{workerFirstRound:true,laterSummaryOnly:true,representativeReplay:false,runRound:runner});
 assert.equal(calls.length,3);assert.equal(basic.result.batch.representativeReplay,undefined);
 for(const key of ['rows','statistics','equipmentStatistics','representativeRound'])assert.deepEqual(basic.result.batch[key],normal.result.batch[key]);
 assert.deepEqual(basic.result.samples,normal.result.samples);
});

test('objective-only screening preserves each physical replication and omits diagnostic payloads',async()=>{
 const data=input();
 data.run={...data.run,durationSeconds:120,rounds:3,numericalResolution:'FAST'};
 const full=await simulateBatch(data,{summaryOnly:true});
 const screen=await simulateBatch({...data,run:{...data.run,scenarioObjectiveOnly:true}},{summaryOnly:true});
 for(const [i,row] of full.result.batch.rows.entries()){
   const compact=screen.result.batch.rows[i];
   assert.equal(compact.seed,row.seed);
   for(const key of ['outputCount','lineOeePercent','totalOverflowUnits','lineRateImpactDenominatorOutput']){
     assert.equal(compact.summary[key],row.summary[key]);
   }
   assert.deepEqual(compact.products,row.products);
   assert.deepEqual(compact.numerics,row.numerics);
   assert.deepEqual(compact.equipmentMetrics,{});
   assert.equal(compact.eventChains,undefined);
 }
 assert.deepEqual(screen.result.accumulationZoneMetrics,{});
 assert(full.result.eventChains);
});
