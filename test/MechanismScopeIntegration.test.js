import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {JSDOM} from 'jsdom';
import {buildMechanismExperimentPlan} from '../src/analysis/ScenarioOptimization.js';
import {selectMechanismCandidateGroups} from '../src/analysis/MechanismSelection.js';

function scopeFixture(){
 const group=(id,seconds,{role='TRIGGER',catalogId='F01',state='FAILURE',originSeconds=seconds}={})=>({key:id+':'+state,equipmentId:id,role,catalogId,state,seconds,originSeconds,episodes:1,continuedSeconds:0,members:[id,'R','prime'],links:id==='R'?[]:[{from:id,to:'R',via:'prime'}],origins:[id+':'+state],events:[{equipmentId:id,catalogId,seconds:originSeconds},...(id==='R'?[]:[{equipmentId:'R',catalogId:'F05',seconds}])].filter(e=>e.seconds>0)});
 const groups=[group('A',30),group('B',25),group('R',20),group('prime',15,{role:'CONTROL_HYPOTHESIS',catalogId:'F13',state:'F13'}),group('T',10),group('P',0,{originSeconds:500})];
 const source={schema:'LINE_EVENT_CHAINS_V1',incidentPolicy:'INCIDENT_ORIGIN_EXCLUSIVE_V1',eventExposurePolicy:'GROUPED_LOCAL_EXPOSURE_V1',referenceId:'R',observedSeconds:900,referenceLossSeconds:100,roots:groups.map(g=>({key:g.key,equipmentId:g.equipmentId,state:g.state,originSeconds:g.originSeconds,episodes:1})),lossGroups:groups,buckets:[],history:[],catalogObservations:groups.flatMap(g=>g.events.map(e=>({...e,measure:'SECONDS'}))),incidentCoverage:{complete:true},incidents:[]};
 const reliability=['A','B','R','T','P'].map(equipmentId=>({equipmentId,tier:'HIGH',kind:'MTTR',path:'noiseProfile.reliability.mttrMinutes',evidence:[{field:'MTTR',value:1,unit:'min'}]}));
 const controls=[{kind:'PRIME',path:'processData.geometry.lpPrimeMm',evidence:[{field:'primeWait',value:1,unit:'min'}]},{kind:'CLEAR_DELAY',path:'processData.accumulation.clearTimeDelaySeconds',evidence:[{field:'clearWaitSeconds',value:1,unit:'s'}]},{kind:'BACKUP_POSITION',path:'processData.accumulation.backupSensorPositionMm',evidence:[{field:'stopOverflow',value:1,unit:'episodes'}]}].map(r=>({...r,equipmentId:'prime',tier:'ZERO'}));
 const diagnosis={referenceId:'R',equipment:[]},observer={rounds:1,durationSeconds:900,eventChainRounds:[source],recommendations:[...controls,...reliability],machines:groups.map(g=>({equipmentId:g.equipmentId,failureSeconds:g.originSeconds})),zones:[{equipmentId:'prime',upstreamId:'A',downstreamId:'R'}]};
 const equipment=[...reliability.map(r=>({id:r.equipmentId,name:r.equipmentId==='R'?'Filler':r.equipmentId==='P'?'Palletizer':r.equipmentId,type:'CUSTOM'})),{id:'prime',name:'Prime conveyor',type:'CONVEYOR'}];
 const change=(equipmentId,path,after=2)=>({equipmentId,path,before:1,after});
 const high=reliability.map(r=>({equipmentId:r.equipmentId,tier:'HIGH',canApply:true,priority:100,changes:[{...change(r.equipmentId,r.path),interventionType:'REPLACEMENT',originTier:'HIGH',external:true,packageId:r.equipmentId}]}));
 const zero=controls.map((r,i)=>({equipmentId:'prime',priority:1000-i,baselineEffective:1,levels:[{...change('prime',r.path),originTier:'ZERO'}]}));
 return {diagnosis,observer,high,zero,simulation:{id:'scope',equipment,results:{summary:{lineOeePacemakerEquipmentId:'R'}}}};
}

test('builder → combined UI candidate pool → coverage selection admits Filler and reserves known leading mechanisms',()=>{
 const fixture=scopeFixture(),plan=buildMechanismExperimentPlan(fixture.diagnosis,fixture.observer),before=JSON.stringify(fixture);
 const dom=new JSDOM('<!doctype html><html lang="en"><body></body></html>',{runScripts:'outside-only'}),w=dom.window;
 try{
  w.STScenarioSearch={controlDiagnostics:()=>fixture.observer,mechanismPlan:buildMechanismExperimentPlan,zeroOFAT:(_sim,{recommendations})=>({groups:fixture.zero.filter(g=>recommendations.some(r=>r.equipmentId===g.equipmentId&&r.path===g.levels[0].path))})};
  w.STScenarios={diagnose:()=>fixture.diagnosis,highPlan:()=>({candidates:fixture.high}),mediumPlan:()=>({candidates:[]}),fields:{}};
  w.STWhatIf={changeInfo:(c,eq)=>({equipment:eq.find(e=>e.id===c.equipmentId)?.name,parameter:c.path})};
  const script=fs.readFileSync('apps-script/MinimalMode.html','utf8').replace(/^<script>|<\/script>\s*$/g,'').replace('function traceStep(step,action,result,reason){','function traceStep(step,action,result,reason){return;').replace('return {renderSearchWorkflow,setupDiagnosisColumns','return {jointCandidates,renderSearchWorkflow,setupDiagnosisColumns');w.eval(script);
  const pool=w.STMinimalMode.jointCandidates(fixture.simulation,{diagnostics:fixture.observer,prioritization:plan});
  assert(pool.some(g=>g.tier==='HIGH'&&g.changes[0].equipmentId==='R'));assert(pool.some(g=>g.tier==='HIGH'&&g.changes[0].equipmentId==='P'));
  const selected=selectMechanismCandidateGroups(pool,plan,{maxFactors:4,maxDesignPoints:16});
  assert.deepEqual(selected.groups.map(g=>g.changes[0].equipmentId),['A','B','R','prime']);assert(selected.coverage.complete);assert.equal(selected.coverage.selectedReferenceShare,.9);
  assert(selected.groups.every(g=>g.mechanismMatches.some(m=>m.relationId&&m.causeEventIds.length)));assert(!selected.groups.some(g=>g.changes[0].equipmentId==='P'));
  assert.equal(JSON.stringify(fixture),before);
 }finally{dom.window.close();}
});
