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
  assert.equal(plan.finalConfirmationRun.seed,original.seed+2000003);assert.equal(plan.finalConfirmationRun.numericalResolution,original.numericalResolution);assert(plan.finalConfirmationRun.provisional&&plan.finalConfirmationRun.requiresFullConfirmationPlan);
  assert.equal(scenarioSearchProfile('MEDIUM',settings).maxCandidates,plan.maxCandidates);
  assert.equal(scenarioSearchRun(original,'MEDIUM',false,3,settings,[]).durationSeconds,plan.explorationRun.durationSeconds);
 }
 assert.deepEqual(budgets,[24,48,96]);assert.deepEqual(windows,[300,900,1800]);
});

test('search windows respect shorter sources, material rare failures and scheduled events',()=>{
 const short=combinedScenarioSearchPlan({...original,durationSeconds:120},[],'FAST');assert.equal(short.explorationRun.durationSeconds,120);assert.equal(short.confirmationRun.durationSeconds,120);
 const rare=combinedScenarioSearchPlan({...original,reliabilityEnabled:true},[{id:'machine',type:'FILLER',noiseProfile:{reliability:{mtbfMinutes:120,mttrMinutes:10}}}],'FAST');
 assert.equal(rare.confirmationRun.durationSeconds,14400);assert.equal(rare.confirmationHorizon.reason,'MATERIAL_RARE_FAILURE');assert(rare.mechanismExposure.pilot.exposureLimited);assert.equal(rare.finalConfirmationRun.durationSeconds,original.durationSeconds);
 const scheduled=combinedScenarioSearchPlan({...original,commands:[{}]},[],'FAST');assert.equal(scheduled.explorationRun.durationSeconds,original.durationSeconds);assert.equal(scheduled.confirmationRun.durationSeconds,original.durationSeconds);
 assert.equal(combinedScenarioSearchPlan({...original,eventsEnabled:false,commands:[{}]},[],'FAST').explorationRun.durationSeconds,300);
});

async function combinedFixture({method='DOE',resolution='FAST',secondsPerBatch=1,cancelStage,regressConfirmation=false,noReferences=false,delayedWinner=false,regressOriginal=false,noCandidates=false,synergy=false,overflowConfirmation=false}={}){
 const runtime={window:{}};vm.runInNewContext(script('SimulationEngine'),runtime);
 const api=runtime.window.STScenarioSearch,DOE=runtime.window.STScenarioDOE;
 const source=fs.readFileSync('apps-script/MinimalMode.html','utf8'),runSource=source.slice(source.indexOf('  function investmentCounts('),source.indexOf('  function stopSearch('));
 const groups=Array.from({length:9},(_,i)=>({tier:i<3?'ZERO':i<6?'MEDIUM':'HIGH',enabled:true,changes:[{equipmentId:'site'+i,path:i<3?'processData.accumulation.blockedTimeDelaySeconds':i<6?'processData.geometry.lactMm':'nominalRatePerSecond',before:1,after:2,originTier:i<3?'ZERO':i<6?'MEDIUM':'HIGH',...(i>=3?{interventionType:i<6?'ACCUMULATION':'REPLACEMENT',external:i>=6}:{}),unit:'s'}]}));
 if(synergy)for(const g of groups.slice(0,2)){g.tier='HIGH';Object.assign(g.changes[0],{path:'nominalRatePerSecond',originTier:'HIGH',interventionType:'REPLACEMENT',external:true});}
 const references=[[groups[0],groups[3]],[groups[1],groups[4]],[groups[2],groups[5],groups[8]]];
 const r={},sim={equipment:groups.map(g=>({id:g.changes[0].equipmentId})),id:'line',whatIf:{},results:r},calls=[],snapshots=[],traces=[];let now=0,stopping=false,saves=0;
 const label={textContent:''};
 const metrics=(gs,run)=>{const units=gs.flatMap(g=>g.changes).reduce((n,c)=>n+c.after-c.before,0);let oee=50+(regressConfirmation&&run.seed===(23+1000003)||regressOriginal&&run.durationSeconds===original.durationSeconds?-units:units);if(delayedWinner&&gs.length){const id=gs[0].changes[0].equipmentId;oee=50+(gs.length!==1?-5:id==='site0'?(run.durationSeconds<3600?10:-3):id==='site3'?(run.durationSeconds<3600?2:5):-5);}if(synergy){const ids=new Set(gs.flatMap(g=>g.changes.map(c=>c.equipmentId)));oee=50+(ids.has('site0')?2:0)+(ids.has('site1')?3:0)+(ids.has('site0')&&ids.has('site1')?4:0);}return {oee,throughput:oee,overflowUnits:overflowConfirmation&&units>0&&run.seed===original.seed+1000003?1:0,durationSeconds:run.durationSeconds,unitOfFlow:'bottles',scenarioFidelity:run.scenarioFidelity,roundMetrics:Array.from({length:run.rounds},(_,i)=>({seed:run.seed+i,durationSeconds:run.durationSeconds,oee,throughput:oee}))};};
 // This control-flow fixture stubs physical measurements. Its source has no
 // numerical completion evidence, so model the production planner's contract
 // explicitly rather than calling source-readiness on that deliberately empty
 // object or silently falling back to old saved-seed outcomes.
 const search={...api,originalPlan:()=>({ready:true,run:original,baseline:metrics([],original),inputUnit:'bottles'}),
  objectiveReference:(_sim,run)=>({available:true,schema:'SCENARIO_OBJECTIVE_REFERENCE_V1',policy:'BASELINE_FIXED_IDEAL_OUTPUT_V1',durationSeconds:run.durationSeconds,unitOfFlow:'bottles',referenceId:'reference',idealOutput:run.durationSeconds/60*100,formatSignature:'fixture'}),
  fullConfirmationPlan:(_sim,pilotPlan,{rounds=pilotPlan.rounds}={})=>({ready:true,policy:'FULL_HORIZON_NEW_SEEDS_V1',baselineMustBeRerun:true,comparisonUsesSavedBaseline:false,
   run:{...original,rounds:Math.min(12,rounds),seed:original.seed+2000003,scenarioFidelity:'PHYSICAL_PRECISE_V1',scenarioControlEvidenceVersion:1},
   confirmationPlan:{...pilotPlan,rounds:Math.min(12,rounds),comparisonDurationSeconds:original.durationSeconds,comparisonUnitOfFlow:'bottles',requiredRounds:null,plannedHalfWidth:null}})};
 const explorer={evaluate:async(model,_changes,cancelled,_offset,run,onProgress)=>{
  calls.push({groups:model.groups||[],run:{...run}});
  for(const f of [0,.2,.5,1]){now+=secondsPerBatch*250;onProgress(f,Math.floor(f*run.rounds),run.rounds);snapshots.push({label:explorer.combinedWorkflow?.workflow.batch?.detail||'',f});if(cancelStage&&explorer.combinedWorkflow?.workflow.batch?.detail?.includes(cancelStage))stopping=true;if(cancelled())throw Error('BATCH_CANCELLED');}
  return metrics(model.groups||[],run);
 }};
 const conf={window:{},document:{documentElement:{lang:'es'}}};vm.runInNewContext(script('ScenarioConfiguration'),conf);
 const context={STScenarioConfiguration:conf.window.STScenarioConfiguration,STScenarioSearch:search,STScenarioDOE:DOE,STScenarioExplorer:explorer,window:{STScenarioSearch:search,STScenarioDOE:DOE,STScenarioExplorer:explorer},STScenarios:{diagnose:()=>({referenceId:'site0',equipment:[]})},state:{saving:false,activeCase:{metadata:{scenarioPackages:{method}}}},performance:{now:()=>now},document:{documentElement:{lang:'en'}},busy:()=>false,result:()=>r,owner:()=>sim,ownerKey:()=>sim.id,sourceSignature:()=> 'source',portfolio:()=>null,isMinimal:()=>!stopping,local:a=>a,tr:a=>a,el:id=>id==='minimal-scenario-resolution'?{value:resolution}:label,progress:(_id,p)=>snapshots.push({progress:p}),sync:()=>{},traceStep:(...args)=>traces.push(args),describeTraceGroups:()=>'',jointCandidates:()=>noCandidates?[]:groups,separateSearchConfigurations:()=>noReferences?[]:references,jointModel:(_s,gs)=>({groups:gs}),boundedGroup:(_s,g)=>g,number:x=>String(x),rejectionReason:x=>x,setTimeout,actions:{markReset(){},save:async()=>{saves++;},capturePlantLimits:()=>true}};
 const execute=new Function(...Object.keys(context),`let searching=false,stopRequested=false,searchSaving=false,searchStartedAt=null,searchProgress=0,searchMessage='',tierMessage=false,traceOwner,traceResult,traceLines=[],traceDialog=null,pendingPortfolio;${runSource};return runPortfolio;`)(...Object.values(context));
 await execute();return {sim,calls,snapshots,traces,references,saves};
}

for(const resolution of ['FAST','BALANCED','PRECISE'])test('combined '+resolution+' stays bounded and performs full-horizon work only for confirmed finalists',async()=>{
 const h=await combinedFixture({resolution}),out=h.sim.whatIf.jointOptimization;assert(out,JSON.stringify(h.traces));
 if(resolution==='FAST'){
   const batches=h.calls.filter(c=>c.run.scenarioObjectiveOnly);
   assert(batches.length>24,'spare screening time covers additional packages');
   assert(batches.every(c=>c.run.rounds===3&&c.run.numericalResolution==='FAST'&&!c.run.scenarioControlEvidenceVersion));
   assert(h.calls.filter(c=>c.run.numericalResolution==='PRECISE').every(c=>!c.run.scenarioObjectiveOnly));
   assert(out.methodology.exploration.testedCandidates<=24+8+16+7+8);
 }else assert(out.methodology.exploration.testedCandidates<=({BALANCED:48,PRECISE:96}[resolution]));
 assert(out.methodology.finalistSelection.count<=4);assert.equal(out.methodology.finalistSelection.protectedIndependentReferences,3);
 assert.equal(out.methodology.attribution.additionalFullHorizonRuns,0);
 const full=h.calls.filter(c=>c.run.durationSeconds===original.durationSeconds);assert(full.length>=2);assert(full.filter(c=>c.groups.length).length<=4);assert.equal(full.filter(c=>!c.groups.length).length,1,'finalists share one freshly measured full-horizon baseline');
 assert(full.every(c=>c.run.seed===original.seed+2000003&&c.run.rounds===out.methodology.confirmation[0].plan.rounds));assert(full.every(c=>c.run.rounds>=3&&c.run.rounds<=12));
 assert(h.calls.filter(c=>c.run.seed!==original.seed+2000003).every(c=>c.run.durationSeconds<original.durationSeconds));
 const usedShortSeeds=new Set(out.methodology.confirmation.flatMap(c=>[...c.plan.pilotSeeds,...c.candidate.roundMetrics.map(r=>r.seed)]));assert(full.every(c=>Array.from({length:c.run.rounds},(_,i)=>c.run.seed+i).every(seed=>!usedShortSeeds.has(seed))));
 assert.equal(out.methodology.fullHorizonConfirmation.policy,'FULL_HORIZON_NEW_SEEDS_V1');assert(out.methodology.fullHorizonConfirmation.sharedSeeds);
 assert(out.methodology.confirmation.every(c=>c.plan.pilotSeeds.every(seed=>!c.candidate.roundMetrics.some(r=>r.seed===seed))));
 const values=h.snapshots.filter(s=>'progress'in s).map(s=>s.progress);assert(values.every((p,i)=>i===0||p>=values[i-1]));assert.equal(values.at(-1),100);
 for(const phase of ['Finalist pilots','Independent confirmation','Full-horizon confirmation'])assert(h.snapshots.some(s=>s.label?.includes(phase)&&s.label.includes('Rounds')&&s.f===.5),phase+' reports live round progress');
 assert.equal(h.saves,1);
});

test('FAST advances after two minutes with only the references already screened',async()=>{
 const h=await combinedFixture({secondsPerBatch:60}),out=h.sim.whatIf.jointOptimization;assert(out);assert.equal(out.methodology.exploration.stopReason,'TIME_BUDGET');assert.equal(out.methodology.finalistSelection.protectedIndependentReferences,1);assert(h.calls.length<=10);
});

test('failed short-window confirmation never spends full-horizon verification',async()=>{
 const h=await combinedFixture({regressConfirmation:true});assert(h.sim.whatIf.jointOptimization);assert.equal(h.sim.whatIf.jointOptimization.oee,50);assert.equal(h.calls.filter(c=>c.run.durationSeconds===original.durationSeconds).length,0);assert(h.sim.whatIf.jointOptimization.bestTested.groups.length);assert(h.sim.whatIf.jointOptimization.bestTested.rejectionReason);
});

test('cancellation during a finalist pilot prevents later batches and saving a result',async()=>{
 const h=await combinedFixture({cancelStage:'Finalist pilots'});assert.equal(h.saves,0);assert.equal(h.sim.whatIf.jointOptimization,undefined);assert(!h.calls.some(c=>c.run.seed===original.seed+1000003));
});

test('cancellation during full-horizon confirmation stops before saving or approving a new result',async()=>{
 const h=await combinedFixture({cancelStage:'Full-horizon confirmation'});assert.equal(h.saves,0);assert.equal(h.sim.whatIf.jointOptimization,undefined);
 const full=h.calls.filter(c=>c.run.durationSeconds===original.durationSeconds);assert.equal(full.length,1);assert.equal(full[0].groups.length,0);assert.equal(full[0].run.seed,original.seed+2000003);
});


test('a short-window leader does not eliminate a different factor that wins the longer pilot',async()=>{
 const h=await combinedFixture({noReferences:true,delayedWinner:true}),out=h.sim.whatIf.jointOptimization;assert(out,JSON.stringify(h.traces));assert.equal(out.oee,55);assert.equal(out.groups[0].changes[0].equipmentId,'site3');assert.equal(out.status,'CONFIRMED_IMPROVEMENT');assert(out.methodology.pilotRanking.length>=2);assert(out.workflow.steps.every(s=>s.state==='COMPLETED'||s.state==='SKIPPED'));
});

test('a failed original-run verification preserves the tested variables and precise rejection stage',async()=>{
 const h=await combinedFixture({regressOriginal:true}),out=h.sim.whatIf.jointOptimization;assert(out);assert.equal(out.groups.length,0);assert.equal(out.status,'NO_CONFIRMED_IMPROVEMENT');assert.equal(out.bestTested.stage,'ORIGINAL');assert.equal(out.bestTested.rejectionReason,'OEE_REGRESSION');assert(out.bestTested.groups.length);
});


test('no eligible factors produces an explicit empty outcome and skips simulations and later stages',async()=>{
 const h=await combinedFixture({noReferences:true,noCandidates:true}),out=h.sim.whatIf.jointOptimization;assert(out);assert.equal(out.status,'NO_FEASIBLE_CANDIDATES');assert.equal(h.calls.length,0);assert.equal(out.bestTested,null);assert(out.workflow.steps.slice(2).every(step=>step.state==='SKIPPED'));
});


test('confirmed actions receive finite paired marginal contributions on three shared confirmation seeds',async()=>{
 const h=await combinedFixture(),out=h.sim.whatIf.jointOptimization,a=out.methodology.attribution;assert.equal(a.basis,'MARGINAL_REMOVAL');assert.equal(a.status,'COMPLETE');assert(a.referenceReused);assert.equal(a.run.rounds,3);assert.equal(a.observations.length,out.groups.length);
 assert(out.groups.length>1);assert(out.groups.every(g=>Number.isFinite(g.gain)&&g.attribution.status==='ESTIMATED'));assert(a.observations.every(o=>o.withoutAction.roundMetrics.map(r=>r.seed).join(',')===a.reference.roundMetrics.map(r=>r.seed).join(',')));
 assert(a.observations.every(o=>o.withoutAction.durationSeconds===a.reference.durationSeconds));assert.equal(a.additionalFullHorizonRuns,0);assert(h.snapshots.some(s=>s.label?.includes('Action contributions')));
});

test('removal contributions include interactions and do not get forced to sum to total improvement',async()=>{
 const h=await combinedFixture({noReferences:true,synergy:true}),out=h.sim.whatIf.jointOptimization;assert.equal(out.oee,59);assert.equal(out.groups.length,2);assert.deepEqual(out.groups.map(g=>g.gain).sort((a,b)=>a-b),[6,7]);assert.equal(out.methodology.attribution.additive,false);
});

test('cancellation in attribution prevents further batches and does not save a partial new result',async()=>{
 const h=await combinedFixture({cancelStage:'Action contributions'});assert.equal(h.saves,0);assert.equal(h.sim.whatIf.jointOptimization,undefined);
});


test('a candidate rejected for overflow still receives diagnostic contributions without becoming confirmed',async()=>{
 const h=await combinedFixture({overflowConfirmation:true}),out=h.sim.whatIf.jointOptimization;
 assert.equal(out.status,'NO_CONFIRMED_IMPROVEMENT');assert.equal(out.oee,50);assert.equal(out.groups.length,0);assert.equal(out.bestTested.rejectionReason,'OVERFLOW_REGRESSION');
 assert.equal(out.methodology.attribution.target,'REVIEW_CANDIDATE');assert.equal(out.methodology.attribution.status,'COMPLETE');assert(out.bestTested.groups.every(g=>Number.isFinite(g.gain)));assert.equal(out.methodology.originalVerification.length,0);
});

test('TOC combined workflow screens the reference, confirms and saves history',async()=>{
 const h=await combinedFixture({method:'TOC',noReferences:true});const out=h.sim.whatIf.jointOptimization;
 assert.ok(out,JSON.stringify(h.traces.slice(-1)));
 assert.equal(out.methodology.configuration.method,'TOC');
 assert.equal(out.status,'CONFIRMED_IMPROVEMENT',JSON.stringify(h.traces.slice(-6)));
 assert(h.calls.every(row=>row.groups.every(g=>g.changes.every(c=>c.equipmentId==='site0'))));
 assert.equal(h.sim.whatIf.packageTrials.at(-1).method,'TOC');
});

test('FAST saves a measured TOC candidate when the final comparison exceeds ten minutes',async()=>{
 const h=await combinedFixture({method:'TOC',noReferences:true,secondsPerBatch:100});
 const saved=h.sim.whatIf.jointOptimization;
 assert.ok(saved,JSON.stringify(h.traces.slice(-2)));
 assert.equal(saved.status,'FAST_TIME_LIMIT');
 assert.ok(saved.bestTested?.groups.length);
 assert.equal(saved.groups.length,0);
 assert.equal(h.saves,1);
 const history=h.sim.whatIf.packageTrials.at(-1);
 assert.equal(history.elapsedSeconds,600);
 assert.equal(history.oee,null);
});

test('TOC retains independent benchmark packages and also pilots a new configuration',async()=>{
 const h=await combinedFixture({method:'TOC'}),m=h.sim.whatIf.jointOptimization.methodology;
 assert.equal(m.finalistSelection.protectedIndependentReferences,h.references.length);
 assert(m.pilotRanking.length>h.references.length);
 for(const groups of h.references)assert(m.confirmation.some(c=>JSON.stringify(c.groups)===JSON.stringify(groups)));
});

test('full-duration evidence is reused only for the same input, fidelity, seeds and observer coverage',()=>{
 const src=script('ScenarioExplorer');
 const block=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
 const lookup=new Function(block('  function validMetrics','  let checkpointDatabase')+
   block('  function savedVerificationMetric','  async function evaluate(')+'return savedVerificationMetric;')();
 const run={durationSeconds:300,rounds:1,seed:12,scenarioFidelity:'PHYSICAL_FAST_V1',scenarioControlEvidenceVersion:1};
 const metric={inputSignature:'exact',durationSeconds:300,overflowEvidenceVersion:2,objectiveEvidenceVersion:1,unitOfFlow:'bottles',
   oee:50,throughput:100,overflowUnits:2,scenarioFidelity:run.scenarioFidelity,controlDiagnostics:{version:1},
   roundMetrics:[{durationSeconds:300,seed:12,oee:50,throughput:100}]};
 const sim={whatIf:{evaluations:[{originalVerification:{candidate:metric}}]}};
 assert.equal(lookup(sim,'exact',run,'bottles'),metric);
 assert.equal(lookup(sim,'other',run,'bottles'),null);
 for(const patch of [{seed:13},{scenarioFidelity:'PHYSICAL_PRECISE_V1'},{scenarioControlEvidenceVersion:2},{rounds:2}]){
   assert.equal(lookup(sim,'exact',{...run,...patch},'bottles'),null);
 }
});
