import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {combinedScenarioSearchPlan,scenarioSearchProfile,scenarioSearchRun} from '../src/analysis/ScenarioSearch.js';

const script=name=>fs.readFileSync('apps-script/'+name+'.html','utf8').match(/<script>([\s\S]*)<\/script>/)[1];
const original={durationSeconds:28800,rounds:10,seed:23,numericalResolution:'PRECISE',reliabilityEnabled:false};

test('resolution controls candidate budgets, exposure and numerical fidelity in combined and independent studies',()=>{
 const windows=[],budgets=[];
 for(const resolution of ['FAST','BALANCED','PRECISE']){
  const plan=combinedScenarioSearchPlan(original,[],resolution),settings={automaticBasic:true,numericalResolution:resolution};
  budgets.push(plan.maxCandidates);windows.push(plan.explorationRun.durationSeconds);
  assert.equal(plan.explorationRun.numericalResolution,resolution);assert.equal(plan.pilotRun.durationSeconds,3600);assert.equal(plan.confirmationRun.durationSeconds,3600);assert.equal(plan.confirmationRun.numericalResolution,'PRECISE');
  assert.equal(scenarioSearchProfile('MEDIUM',settings).maxCandidates,plan.maxCandidates);
  assert.equal(scenarioSearchRun(original,'MEDIUM',false,3,settings,[]).durationSeconds,plan.explorationRun.durationSeconds);
 }
 assert.deepEqual(budgets,[24,48,96]);assert.deepEqual(windows,[300,900,1800]);
});

test('search windows respect shorter sources, material rare failures and scheduled events',()=>{
 const short=combinedScenarioSearchPlan({...original,durationSeconds:120},[],'FAST');assert.equal(short.explorationRun.durationSeconds,120);assert.equal(short.confirmationRun.durationSeconds,120);
 const rare=combinedScenarioSearchPlan({...original,reliabilityEnabled:true},[{id:'machine',type:'FILLER',noiseProfile:{reliability:{mtbfMinutes:120,mttrMinutes:10}}}],'FAST');
 assert.equal(rare.confirmationRun.durationSeconds,7200);assert.equal(rare.confirmationHorizon.reason,'MATERIAL_RARE_FAILURE');
 const scheduled=combinedScenarioSearchPlan({...original,commands:[{}]},[],'FAST');assert.equal(scheduled.explorationRun.durationSeconds,original.durationSeconds);assert.equal(scheduled.confirmationRun.durationSeconds,original.durationSeconds);
 assert.equal(combinedScenarioSearchPlan({...original,eventsEnabled:false,commands:[{}]},[],'FAST').explorationRun.durationSeconds,300);
});

async function combinedFixture({resolution='FAST',secondsPerBatch=1,cancelStage,regressConfirmation=false}={}){
 const runtime={window:{}};vm.runInNewContext(script('SimulationEngine'),runtime);
 const api=runtime.window.STScenarioSearch,DOE=runtime.window.STScenarioDOE;
 const source=fs.readFileSync('apps-script/MinimalMode.html','utf8'),runSource=source.slice(source.indexOf('  async function runPortfolio('),source.indexOf('  function stopSearch('));
 const groups=Array.from({length:9},(_,i)=>({tier:i<3?'ZERO':i<6?'MEDIUM':'HIGH',enabled:true,changes:[{equipmentId:'site'+i,path:i<3?'processData.accumulation.blockedTimeDelaySeconds':i<6?'processData.geometry.lactMm':'nominalRatePerSecond',before:1,after:2,originTier:i<3?'ZERO':i<6?'MEDIUM':'HIGH',...(i>=3?{interventionType:i<6?'ACCUMULATION':'REPLACEMENT',external:i>=6}:{}),unit:'s'}]}));
 const references=[[groups[0],groups[3]],[groups[1],groups[4]],[groups[2],groups[5],groups[8]]];
 const r={},sim={id:'line',whatIf:{},results:r},calls=[],snapshots=[],traces=[];let now=0,stopping=false,saves=0;
 const label={textContent:''};
 const metrics=(gs,run)=>{const units=gs.flatMap(g=>g.changes).reduce((n,c)=>n+c.after-c.before,0),oee=50+(regressConfirmation&&run.seed===(23+1000003)?-units:units);return {oee,throughput:oee,overflowUnits:0,durationSeconds:run.durationSeconds,unitOfFlow:'bottles',scenarioFidelity:run.scenarioFidelity,roundMetrics:Array.from({length:run.rounds},(_,i)=>({seed:run.seed+i,durationSeconds:run.durationSeconds,oee,throughput:oee}))};};
 const search={...api,originalPlan:()=>({ready:true,run:original,baseline:metrics([],original),inputUnit:'bottles'})};
 const explorer={evaluate:async(model,_changes,cancelled,_offset,run,onProgress)=>{
  calls.push({groups:model.groups||[],run:{...run}});
  for(const f of [0,.2,.5,1]){now+=secondsPerBatch*250;onProgress(f,Math.floor(f*run.rounds),run.rounds);snapshots.push({label:label.textContent,f});if(cancelStage&&label.textContent.includes(cancelStage))stopping=true;if(cancelled())throw Error('BATCH_CANCELLED');}
  return metrics(model.groups||[],run);
 }};
 const context={STScenarioSearch:search,STScenarioDOE:DOE,STScenarioExplorer:explorer,window:{STScenarioSearch:search,STScenarioDOE:DOE,STScenarioExplorer:explorer},STScenarios:{diagnose:()=>({referenceId:'reference',equipment:[]})},state:{saving:false},performance:{now:()=>now},document:{documentElement:{lang:'en'}},busy:()=>false,result:()=>r,owner:()=>sim,ownerKey:()=>sim.id,sourceSignature:()=> 'source',portfolio:()=>null,isMinimal:()=>!stopping,local:a=>a,tr:a=>a,el:id=>id==='minimal-scenario-resolution'?{value:resolution}:label,progress:(_id,p)=>snapshots.push({progress:p}),sync:()=>{},traceStep:(...args)=>traces.push(args),describeTraceGroups:()=>'',jointCandidates:()=>groups,separateSearchConfigurations:()=>references,jointModel:(_s,gs)=>({groups:gs}),boundedGroup:(_s,g)=>g,number:x=>String(x),rejectionReason:x=>x,setTimeout,actions:{markReset(){},save:async()=>{saves++;},capturePlantLimits:()=>true}};
 const execute=new Function(...Object.keys(context),`let searching=false,stopRequested=false,searchSaving=false,searchStartedAt=null,searchProgress=0,searchMessage='',tierMessage=false,traceOwner,traceResult,traceLines=[],traceDialog=null,pendingPortfolio;${runSource};return runPortfolio;`)(...Object.values(context));
 await execute();return {sim,calls,snapshots,traces,references,saves};
}

for(const resolution of ['FAST','BALANCED','PRECISE'])test('combined '+resolution+' stays bounded and performs full-horizon work only for confirmed finalists',async()=>{
 const h=await combinedFixture({resolution}),out=h.sim.whatIf.jointOptimization;assert(out,JSON.stringify(h.traces));
 assert(out.methodology.exploration.testedCandidates<=({FAST:24,BALANCED:48,PRECISE:96}[resolution]));
 assert(out.methodology.finalistSelection.count<=4);assert.equal(out.methodology.finalistSelection.protectedIndependentReferences,3);
 assert.equal(out.methodology.attribution.additionalFullHorizonRuns,0);
 const full=h.calls.filter(c=>c.run.durationSeconds===original.durationSeconds);assert(full.length<=4);assert(full.every(c=>c.run.seed===original.seed&&c.run.rounds===original.rounds));
 assert(h.calls.filter(c=>c.run.seed!==original.seed).every(c=>c.run.durationSeconds<original.durationSeconds));
 assert(out.methodology.confirmation.every(c=>c.plan.pilotSeeds.every(seed=>!c.candidate.roundMetrics.some(r=>r.seed===seed))));
 const values=h.snapshots.filter(s=>'progress'in s).map(s=>s.progress);assert(values.every((p,i)=>i===0||p>=values[i-1]));assert.equal(values.at(-1),100);
 for(const phase of ['Finalist pilots','Independent confirmation','Original-run verification'])assert(h.snapshots.some(s=>s.label?.includes(phase)&&s.label.includes('Rounds')&&s.f===.5),phase+' reports live round progress');
 assert.equal(h.saves,1);
});

test('exploration deadline retains references and continues to confirmation instead of adding neighbors forever',async()=>{
 const h=await combinedFixture({secondsPerBatch:60}),out=h.sim.whatIf.jointOptimization;assert(out);assert.equal(out.methodology.exploration.stopReason,'TIME_BUDGET');assert.equal(out.methodology.finalistSelection.protectedIndependentReferences,3);assert(h.calls.length<30);
});

test('failed short-window confirmation never spends full-horizon verification',async()=>{
 const h=await combinedFixture({regressConfirmation:true});assert(h.sim.whatIf.jointOptimization);assert.equal(h.sim.whatIf.jointOptimization.oee,50);assert.equal(h.calls.filter(c=>c.run.durationSeconds===original.durationSeconds).length,0);
});

test('cancellation during a finalist pilot prevents later batches and saving a result',async()=>{
 const h=await combinedFixture({cancelStage:'Finalist pilots'});assert.equal(h.saves,0);assert.equal(h.sim.whatIf.jointOptimization,undefined);assert(!h.calls.some(c=>c.run.seed===original.seed+1000003));
});
