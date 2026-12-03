import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMechanismExperimentPlan,prioritizeScenarioLosses} from '../src/analysis/ScenarioOptimization.js';
import {summarizeObservationTables} from '../src/analysis/ObservationTables.js';

const time=(equipmentId,catalogId,seconds)=>({equipmentId,catalogId,seconds});
function group(id,seconds,{catalogId='F01',role='TRIGGER',events=[],origins,via='belt',state='FAILURE',originSeconds=seconds}={}){
 return {key:id+':'+state,equipmentId:id,state,catalogId,role,seconds,originSeconds,episodes:1,continuedSeconds:0,events:[time(id,catalogId,Math.max(originSeconds,1)),...(id==='R'?[]:[time('R','F05',seconds)]),...events].filter(e=>e.seconds>0),members:[id,'R',via],links:id==='R'?[]:[{from:id,to:'R',via}],origins:origins||[id+':'+state]};
}
function controls(groups,recommendations,zones=[{equipmentId:'belt',upstreamId:'A',downstreamId:'R'}]){
 const source={schema:'LINE_EVENT_CHAINS_V1',incidentPolicy:'INCIDENT_ORIGIN_EXCLUSIVE_V1',eventExposurePolicy:'GROUPED_LOCAL_EXPOSURE_V1',referenceId:'R',observedSeconds:900,referenceLossSeconds:groups.reduce((n,g)=>n+g.seconds,0),roots:groups.filter(g=>g.equipmentId).map(g=>({key:g.key,equipmentId:g.equipmentId,state:g.state,originSeconds:g.originSeconds,episodes:1})),lossGroups:groups,buckets:[],history:[],catalogObservations:groups.flatMap(g=>g.events.map(e=>({...e,measure:'SECONDS',count:1,units:0}))),incidentCoverage:{complete:true},incidents:[]};
 return {rounds:1,durationSeconds:900,eventChainRounds:[source],recommendations,zones,machines:groups.filter(g=>g.equipmentId).map(g=>({equipmentId:g.equipmentId,failureSeconds:g.originSeconds,failureCount:1}))};
}
const diagnose={referenceId:'R',equipment:[]};
const rec=(equipmentId,kind,path,tier='ZERO',evidence=[])=>({equipmentId,kind,path,tier,evidence});
const failure=id=>rec(id,'MTTR','noiseProfile.reliability.mttrMinutes','HIGH',[{field:'MTTR',value:1,unit:'min'}]);

test('Pareto starts at 80%; primary Filler origin precedes a long local stop with zero reference loss',()=>{
 const c=controls([group('A',50),group('R',30),group('B',20),group('P',0,{originSeconds:500})],[failure('A'),failure('R'),failure('B'),failure('P')]);
 const before=JSON.stringify(c),p=buildMechanismExperimentPlan(diagnose,c);
 assert.equal(prioritizeScenarioLosses(diagnose,c).coverage,.8);assert.equal(p.coverage,.8);
 assert.deepEqual(p.chains.filter(r=>r.primary).map(r=>r.key),['A:FAILURE','R:FAILURE']);
 const filler=p.recommendations.find(r=>r.equipmentId==='R'),pallet=p.recommendations.find(r=>r.equipmentId==='P');
 assert.equal(filler.lossPriority,30);assert.equal(filler.selectionBand,0);assert.equal(pallet.lossPriority,0);assert(pallet.experimentEligible);assert.equal(pallet.selectionBand,3);
 assert(p.recommendations.indexOf(filler)<p.recommendations.indexOf(pallet));
 const label=summarizeObservationTables(c.eventChainRounds.map(eventChains=>({eventChains}))).relations.find(r=>r.key==='R:FAILURE');
 assert.equal(filler.mechanismMatches[0].relationId,label.id);assert.deepEqual(filler.mechanismMatches[0].causeEventIds,label.causeEventIds);
 assert.equal(JSON.stringify(c),before);
});

test('route membership does not award all conveyor controls the complete chain loss',()=>{
 const c=controls([group('A',100,{events:[time('belt','F07',12)]})],[
  rec('belt','LENGTH','processData.geometry.lactMm','MEDIUM',[{field:'starved',value:3,unit:'min'}]),
  rec('belt','PRIME','processData.geometry.lpPrimeMm','ZERO',[{field:'primeWait',value:3,unit:'min'}]),
  rec('belt','CLEAR_DELAY','processData.accumulation.clearTimeDelaySeconds','ZERO',[{field:'clearWaitSeconds',value:2,unit:'s'}]),
  rec('belt','BACKUP_DELAY','processData.accumulation.blockedTimeDelaySeconds','ZERO',[{field:'pulseCommands',value:2,unit:'episodes'}])]);
 const p=buildMechanismExperimentPlan(diagnose,c),byKind=kind=>p.recommendations.find(r=>r.kind===kind);
 assert.equal(byKind('LENGTH').lossPriority,12);assert.equal(byKind('LENGTH').mechanismMatches[0].role,'PROPAGATION_MITIGATION');
 assert.equal(byKind('PRIME').lossPriority,0);assert(byKind('PRIME').mechanismMatches[0].needsDiscrimination);
 assert.equal(byKind('CLEAR_DELAY').lossPriority,0);assert.equal(byKind('BACKUP_DELAY').lossPriority,0);
 assert.equal(byKind('CLEAR_DELAY').mechanismMatches[0].role,'LOCAL_DIAGNOSTIC');assert(byKind('CLEAR_DELAY').experimentEligible);
 const mechanism=p.mechanisms.find(m=>m.mechanism==='USABLE_ACCUMULATION');assert.deepEqual(mechanism.factorPaths,['processData.geometry.lactMm']);assert.equal(mechanism.admissibility,'PHYSICAL_LEVELS_AND_PACKAGES_REQUIRE_VALIDATION');
});

test('a recorded prime restriction supports prime, not an unrelated release timer at the same conveyor',()=>{
 const c=controls([group('belt',50,{catalogId:'F13',role:'CONTROL_HYPOTHESIS',state:'F13'})],[
  rec('belt','PRIME','processData.geometry.lpPrimeMm'),
  rec('belt','CLEAR_DELAY','processData.accumulation.clearTimeDelaySeconds','ZERO',[{field:'clearWaitSeconds',value:10,unit:'s'}])]);
 const p=buildMechanismExperimentPlan(diagnose,c),prime=p.recommendations.find(r=>r.kind==='PRIME'),clear=p.recommendations.find(r=>r.kind==='CLEAR_DELAY');
 assert.equal(prime.lossPriority,50);assert.equal(prime.mechanismMatches[0].role,'DIRECT_CONTROL');assert.equal(clear.lossPriority,0);assert.equal(clear.selectionBand,3);
});

test('concurrent reference minutes remain one discrimination problem and never become full factor credit',()=>{
 const concurrent={...group('X',40),key:'COMPETING_ORIGINS',equipmentId:null,state:null,catalogId:'U02',role:'CONCURRENT',origins:['A:FAILURE','B:FAILURE'],events:[time('R','F05',40)]};
 const c=controls([group('A',0,{originSeconds:100}),group('B',0,{originSeconds:100}),concurrent],[failure('A'),failure('B')]);
 const p=buildMechanismExperimentPlan(diagnose,c);assert.equal(p.totalSeconds,40);assert.equal(p.unresolved.length,1);assert.equal(p.unresolved[0].referenceSeconds,40);
 for(const r of p.recommendations){assert(r.experimentEligible);assert.equal(r.lossPriority,0);assert.equal(r.selectionBand,1);assert(r.mechanismMatches.some(m=>m.role==='DISCRIMINATION'&&m.prioritySeconds===0));}
});

test('zero-reference control and capacity evidence remain secondary probes without manufactured loss',()=>{
 const c=controls([group('belt',0,{catalogId:'F13',role:'CONTROL_HYPOTHESIS',state:'F13',originSeconds:75})],[
  rec('belt','PRIME','processData.geometry.lpPrimeMm'),rec('P','CAPACITY','nominalRatePerSecond','HIGH',[{field:'CAPACITY',value:98,unit:'%'}])]);
 const p=buildMechanismExperimentPlan(diagnose,c);assert.equal(p.totalSeconds,0);
 for(const r of p.recommendations){assert.equal(r.lossPriority,0);assert(r.experimentEligible);assert.equal(r.selectionBand,3);}
 assert.equal(p.recommendations.find(r=>r.kind==='CAPACITY').mechanismMatches[0].evidenceScope,'LOCAL_EVIDENCE_WITHOUT_REFERENCE_ATTRIBUTION');
});

test('incomplete temporal coverage remains explicit and unknown variable kinds do not become capacity factors',()=>{
 const c=controls([group('A',100)],[failure('A'),rec('belt','UNSUPPORTED','arbitrary','ZERO',[{field:'x',value:100,unit:'min'}])]);
 c.durationSeconds=1000;
 const p=buildMechanismExperimentPlan(diagnose,c);assert(!p.causalComplete);assert.equal(p.relationCoverage.length,0);
 const known=p.recommendations.find(r=>r.equipmentId==='A');assert(known.experimentEligible);assert.equal(known.lossPriority,0);assert(known.needsDiscrimination);assert.equal(known.mechanismMatches[0].evidenceScope,'TEMPORAL_COVERAGE_INCOMPLETE');
 const unsupported=p.recommendations.find(r=>r.kind==='UNSUPPORTED');assert(!unsupported.experimentEligible);assert.equal(unsupported.selectionBand,4);
});
