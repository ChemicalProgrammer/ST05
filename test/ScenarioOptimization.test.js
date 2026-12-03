import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
import {prioritizeScenarioLosses,scenarioContinuousChanges,scenarioResponseSurfacePlan,scenarioCurvatureEvidence,fitScenarioResponseSurface,scenarioSensitivityPlan,selectRobustScenarioCandidate} from '../src/analysis/ScenarioOptimization.js';
import {applyScenarioChanges,planScenarios,scenarioScopeAllows} from '../src/analysis/ScenarioPlanner.js';
import {createScenarioDOE} from '../src/analysis/ScenarioDOE.js';
import {designScenarioPackages} from '../src/analysis/ScenarioSearch.js';
import {scenarioEvidenceInput,simulatedEvidence} from './helpers/ScenarioEvidenceFixture.js';

const script=name=>fs.readFileSync('apps-script/'+name+'.html','utf8').match(/<script>([\s\S]*)<\/script>/)[1];
const length='processData.geometry.lactMm',delay='processData.accumulation.blockedTimeDelaySeconds';
const response=(levels,fn)=>({levels,oee:fn(levels),throughput:fn(levels),feasible:true,roundMetrics:[11,12,13].map(seed=>({seed,oee:fn(levels)+seed*.01,throughput:fn(levels)+seed*.01}))});

test('reference Pareto counts no propagated downtime or overlapping control substates twice and retains the tail',()=>{
 const diagnosis={referenceId:'R',equipment:[{equipmentId:'A',failureSeconds:800},{equipmentId:'R',failureSeconds:40,microStopSeconds:5,blockedSeconds:45,starvedSeconds:10,backupStopSeconds:45}]};
 const out=prioritizeScenarioLosses(diagnosis,{recommendations:[{equipmentId:'A',tier:'HIGH'}],zones:[]});
 assert.equal(out.totalSeconds,100);assert.equal(out.states.length,4);assert.equal(out.states.filter(s=>s.primary).length,2);assert(out.remainingCausesRetained);assert.equal(out.states.at(-1).cumulativeShare,1);
});

test('Medium installs length with Zero delay and speed while retaining categories and package integrity',()=>{
 const context=vm.createContext({});vm.runInContext(fs.readFileSync('apps-script/DemoCaseFactory.gs','utf8'),context);
 const sim={id:'mixed',equipment:JSON.parse(JSON.stringify(context.createDemoCaseRequest_().equipment)),dynamicConfig:{durationSeconds:120}};
 for(const e of sim.equipment.filter(e=>e.type==='CONVEYOR')){e.processData.geometry.lactMm=1000;e.processData.geometry.lpPrimeMm=200;e.processData.accumulation.backupSensorPositionMm=100;}
 const pack=planScenarios(sim).candidates.find(p=>p.tier==='MEDIUM'&&p.canApply),belt=sim.equipment.find(e=>e.id===pack.equipmentId);
 const timer={equipmentId:belt.id,path:delay,before:belt.processData.accumulation.blockedTimeDelaySeconds??null,after:1,originTier:'ZERO',unit:'s'};
 const changes=[...pack.changes,timer],copy=applyScenarioChanges(sim,changes,{tier:'MEDIUM',previewOnly:true});
 assert.equal(copy.equipment.find(e=>e.id===belt.id).processData.accumulation.blockedTimeDelaySeconds,1);
 assert.equal(changes.at(-1).originTier,'ZERO');assert(scenarioScopeAllows(timer,'MEDIUM'));assert(scenarioScopeAllows(timer,'HIGH'));
 assert.throws(()=>applyScenarioChanges(sim,[...pack.changes.filter(c=>c.path!==length),timer],{tier:'MEDIUM'}),/GEOMETRY_REQUIRED/);
 assert.throws(()=>applyScenarioChanges(sim,changes,{tier:'ZERO'}),/CATEGORY_MISMATCH/);
});

test('atomic High replacement and Zero controls enter a common factorial without splitting supplier packages',()=>{
 const controls={equipmentId:'belt',path:delay,before:1,after:2,originTier:'ZERO'};
 const replacement={equipmentId:'packer',path:'nominalRatePerSecond',before:1,after:2,originTier:'HIGH',interventionType:'REPLACEMENT',external:true,packageId:'machine',packagePaths:['nominalRatePerSecond']};
 const design=designScenarioPackages([{packageId:'machine',changes:[replacement]},{packageId:'timer',changes:[controls]}]);
 assert.equal(design.designPoints.length,4);assert.deepEqual(design.designPoints.at(-1).changes.map(c=>c.originTier),['HIGH','ZERO']);
 const surface=scenarioResponseSurfacePlan(design);assert.equal(surface.ready,false);
});

test('center evidence distinguishes a linear response from a curved response on matched seeds',()=>{
 const corners=[[-1], [1]].map(x=>response(x,([a])=>60+2*a));
 const linear=scenarioCurvatureEvidence(corners,response([0],()=>60));assert.equal(linear.warrantsRsm,false);
 const curved=scenarioCurvatureEvidence(corners,response([0],()=>65));assert.equal(curved.warrantsRsm,true);assert.equal(curved.mean,5);
 const bad=response([0],()=>65);bad.roundMetrics[0].seed=99;assert.equal(scenarioCurvatureEvidence(corners,bad).available,false);
});

test('local quadratic recovers an interior two-factor optimum and never interpolates replacement specifications',()=>{
 const factors=[{equipmentId:'belt',path:delay,before:1,low:1,high:3,originTier:'ZERO'}, {equipmentId:'belt',path:'processData.accumulation.clearTimeDelaySeconds',before:1,low:1,high:3,originTier:'ZERO'}];
 const design=createScenarioDOE(factors),plan=scenarioResponseSurfacePlan(design);
 const objective=([a,b])=>70-4*(a-.3)**2-2*(b+.2)**2+a*b*.1;
 const observations=[...design.designPoints,...plan.points].map(p=>response(p.levels,objective));
 const fit=fitScenarioResponseSurface(plan,observations);assert(fit.available);assert(fit.residualRmse<1e-9);
 assert(Math.abs(fit.levels[0]-.3)<.02);assert(Math.abs(fit.levels[1]+.2)<.02);assert(fit.changes.every(c=>c.after>=1&&c.after<=3));
 const sensitivity=scenarioSensitivityPlan(fit.changes,factors);assert.equal(sensitivity.trials.length,4);assert(sensitivity.trials.flatMap(t=>t.changes).every(c=>c.after>=1&&c.after<=3));
 assert.equal(fitScenarioResponseSurface(plan,[observations[0]]).available,false);
});

test('Medium center restores a Zero-only control when the length is at the installed baseline',()=>{
 const factors=[{equipmentId:'belt',path:length,before:1000,low:1000,high:2000,originTier:'MEDIUM',interventionType:'ACCUMULATION',packageId:'buffer',packagePaths:[length,'processData.accumulation.backupSensorPositionMm']}, {equipmentId:'belt',path:'processData.accumulation.backupSensorPositionMm',before:100,low:100,high:200,originTier:'MEDIUM',interventionType:'ACCUMULATION',packageId:'buffer',packagePaths:[length,'processData.accumulation.backupSensorPositionMm']}];
 const changes=scenarioContinuousChanges(factors,[-1,0]);assert.equal(changes.length,1);assert.equal(changes[0].originTier,'ZERO');assert.equal(changes[0].packageId,undefined);
});

test('combined search protects intact independent settings and confirms finalists on common new seeds',async()=>{
 const runtime={window:{}};vm.runInNewContext(script('SimulationEngine'),runtime);
 const api=runtime.window.STScenarioSearch,DOE=runtime.window.STScenarioDOE;
 const source=fs.readFileSync('apps-script/MinimalMode.html','utf8');
 const run=source.slice(source.indexOf('  async function runPortfolio('),source.indexOf('  function stopSearch('));
 const zero={tier:'ZERO',enabled:true,changes:[{equipmentId:'belt',path:delay,before:1,after:2,originTier:'ZERO'}]};
 const medium={tier:'MEDIUM',enabled:true,changes:[{equipmentId:'belt',path:length,before:1000,after:2000,originTier:'MEDIUM',interventionType:'ACCUMULATION'}]};
 const independent=[{...medium,changes:[...medium.changes,...zero.changes]}];
 const r={},sim={id:'line',whatIf:{},results:r},calls=[],traces=[];
 const metrics=(groups,run)=>{const changes=groups.flatMap(g=>g.changes),l=changes.find(c=>c.path===length)?.after??1000,d=changes.find(c=>c.path===delay)?.after??1;const oee=50+8*(l-1000)/1000+2*(d-1);return {oee,throughput:oee,overflowUnits:0,durationSeconds:run.durationSeconds,unitOfFlow:'bottles',scenarioFidelity:run.scenarioFidelity,roundMetrics:Array.from({length:run.rounds},(_,i)=>({seed:run.seed+i,durationSeconds:run.durationSeconds,oee,throughput:oee}))};};
 const original={durationSeconds:300,rounds:3,seed:23,numericalResolution:'PRECISE'};
 const finalRun={...original,seed:original.seed+2000003,rounds:3,scenarioFidelity:'PHYSICAL_PRECISE_V1'},sourceBefore=JSON.stringify({results:sim.results,run:sim.dynamicConfig,equipment:sim.equipment});
 const context={window:{STScenarioSearch:{...api,originalPlan:()=>({ready:true,run:original,baseline:metrics([],original),inputUnit:'bottles'}),fullConfirmationPlan:()=>({ready:true,run:finalRun,policy:'FULL_HORIZON_NEW_SEEDS_V1'})},STScenarioDOE:DOE,STMotion:null,STScenarioExplorer:{evaluate:async(model,_c,_cancel,_offset,run)=>{calls.push({groups:model.groups||[],run:{...run}});return metrics(model.groups||[],run);}}},state:{saving:false},performance:{now:()=>0},document:{documentElement:{lang:'en'}},busy:()=>false,result:()=>r,owner:()=>sim,ownerKey:()=>sim.id,sourceSignature:()=> 'source',portfolio:()=>null,isMinimal:()=>true,local:a=>a,tr:a=>a,el:()=>({value:'FAST',textContent:''}),progress:()=>{},sync:()=>{},traceStep:(...args)=>traces.push(args),describeTraceGroups:()=>'',jointCandidates:()=>[zero,medium],separateSearchConfigurations:()=>[independent],jointModel:(_sim,groups)=>({groups}),boundedGroup:(_s,g)=>g,number:x=>String(x),rejectionReason:x=>x,setTimeout,actions:{markReset(){},save:async()=>{},capturePlantLimits:()=>true}};
 context.STScenarioExplorer=context.window.STScenarioExplorer;context.STScenarioSearch=context.window.STScenarioSearch;context.STScenarioDOE=DOE;context.STScenarios={diagnose:()=>({referenceId:'reference',equipment:[]})};
 const execute=new Function(...Object.keys(context),`let searching=false,stopRequested=false,searchSaving=false,searchStartedAt=null,searchProgress=0,searchMessage='',tierMessage=false,traceOwner,traceResult,traceLines=[],traceDialog=null,pendingPortfolio;${run};return runPortfolio;`)(...Object.values(context));
 await execute();
 const out=sim.whatIf.jointOptimization;assert(out,'combined search saved its outcome: '+JSON.stringify(traces));assert.equal(out.oee,60);assert.equal(out.analysisOnly,false);
 assert(out.methodology.confirmation.some(c=>c.groups.length===1&&c.groups[0].changes.length===2));
 const checked=out.methodology.confirmation;assert(checked.length);assert(checked.every(c=>c.check.passed));
 assert(checked.every(c=>JSON.stringify(c.candidate.roundMetrics.map(r=>r.seed))===JSON.stringify(checked[0].candidate.roundMetrics.map(r=>r.seed))));
 assert(checked.every(c=>c.plan.pilotSeeds.every(seed=>!c.candidate.roundMetrics.some(r=>r.seed===seed))));
 assert(calls.some(c=>c.groups.length===1&&c.groups[0].changes.length===2&&c.run.seed===finalRun.seed));
 assert(out.methodology.originalVerification.length);assert(out.methodology.originalVerification.every(check=>check.check?.passed&&check.run.durationSeconds===original.durationSeconds&&check.run.seed===finalRun.seed));
 assert.equal(JSON.stringify({results:sim.results,run:sim.dynamicConfig,equipment:sim.equipment}),sourceBefore);
});

for(const tier of ['ZERO','MEDIUM','HIGH'])test('real physical '+tier+' search preserves the source and records the optimization stages', {timeout:30000}, async()=>{
 const dom=new JSDOM('<article></article>',{runScripts:'outside-only'}),w=dom.window;
 try{
  w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.__ST_TEXT__=key=>key;w.STIcons={svg:()=>'<svg></svg>',button:()=>{}};w.STPreferences={read:()=>null,write:()=>true};w.STErrors={register(){},capture(){}};w.STScenarioText={MEDIUM:'Medium CAPEX'};
  for(const name of ['ClientUtils','Subsection','SimulationEngine','WhatIf']){const raw=fs.readFileSync('apps-script/'+name+'.html','utf8');const matches=[...raw.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];if(matches.length)for(const m of matches)w.eval(m[1]);else w.eval(raw);}
  const context=vm.createContext({});vm.runInContext(fs.readFileSync('apps-script/DemoCaseFactory.gs','utf8'),context);
  const sim={id:'physical',unitOfFlow:'bottles',equipment:JSON.parse(JSON.stringify(context.createDemoCaseRequest_().equipment)),dynamicConfig:{durationSeconds:120,rounds:3,seed:51,tickSeconds:.25,sampleEverySeconds:5,commands:[]}};
  for(const e of sim.equipment.filter(e=>e.type==='CONVEYOR')){e.processData.geometry.lactMm=1000;e.processData.geometry.lpPrimeMm=200;e.processData.accumulation.backupSensorPositionMm=100;}
  const source=await w.SimulatorEngine.simulateBatch({case:sim,run:sim.dynamicConfig},{summaryOnly:true});assert(source.ok,JSON.stringify(source.error));
  sim.results={...source.result,replicationStatus:{state:'COMPLETE',rounds:3,baseSeed:51}};
  const record={simulations:[sim],metadata:{workspaceMode:'MINIMAL'}};const before=JSON.stringify({equipment:sim.equipment,run:sim.dynamicConfig,results:sim.results});
  w.eval(script('ScenarioExplorer'));w.STScenarioExplorer.connectCase(()=>record,()=>{});
  w.STLinePerformance={designProfile:()=>({points:[]})};
  const plan=w.STScenarios[tier==='MEDIUM'?'mediumPlan':tier==='HIGH'?'highPlan':'plan'](sim),project={id:tier+'-study',kind:'CAPEX',tier,searchScope:tier,compact:true,explore:true,searchDerivedDOE:true,changes:plan.candidates.filter(p=>p.canApply).flatMap(p=>p.changes)};
  const host=w.document.querySelector('article');w.STScenarioExplorer.attach(host,project,()=>{},sim,plan);
  const outcome=await host._runMinimalSearch();
  assert(outcome.started,JSON.stringify(outcome));assert.notEqual(outcome.status,'INTERRUPTED',JSON.stringify(outcome));
  const evaluation=sim.whatIf.evaluations.find(e=>e.tier===tier);assert(evaluation.phaseAudit?.observerDesigns?.length,JSON.stringify({status:evaluation.status,error:evaluation.error}));
  const observations=evaluation.phaseAudit.observerDesigns.flatMap(s=>s.observations);
  if(tier==='MEDIUM')assert(observations.some(o=>o.feasible&&o.changes.some(c=>c.path===length)&&o.changes.some(c=>c.originTier==='ZERO')),'physical joint length/control trials are feasible');
  if(tier==='HIGH')assert(observations.some(o=>o.feasible&&o.changes.some(c=>c.originTier==='HIGH')&&o.changes.some(c=>c.originTier==='ZERO')),'physical joint replacement/control trials are feasible');
  assert(evaluation.phaseAudit.responseSurface);assert.equal(evaluation.phaseAudit.pareto.policy,'MECHANISM_GUIDED_DOE_V1');assert.equal(evaluation.phaseAudit.pareto.paretoPolicy,'REFERENCE_CHAIN_PARETO_V2');
  if(evaluation.phaseAudit.experimentalDesign){
    const design=evaluation.phaseAudit.experimentalDesign;assert(design.ready,JSON.stringify({status:design.status,model:design.model}));assert.equal(design.model.rank,design.model.parameterCount);assert(design.baseIncluded);
    const studies=evaluation.phaseAudit.observerDesigns.filter(study=>study.analysis?.primaryInference==='PER_SEED_MODEL_CONTRASTS');assert(studies.length,'the deliberate mechanism design was actually analyzed');assert(studies.every(study=>study.analysis.pooledF?.available===false),'ordinary pooled-error ANOVA is never claimed for correlated seed blocks');
  }
  const replicated=observations.filter(o=>o.feasible).flatMap(o=>o.roundMetrics||[]);assert(replicated.length);assert(replicated.every(row=>Number.isFinite(row.designOee)&&Number.isFinite(row.idealOutput)&&Number.isFinite(row.oee)),'physical trial rows retain their design OEE and a comparable fixed ideal');
  assert(evaluation.trials<=evaluation.searchLimits.maxCandidates);
  assert.equal(JSON.stringify({equipment:sim.equipment,run:sim.dynamicConfig,results:sim.results}),before);
 }finally{w.close();}
});


test('practical ties prefer a tested robust neighborhood, then the lower CAPEX intervention',()=>{
 const baseline={oee:50,throughput:50,overflowUnits:0},a={changes:[{interventionType:'ACCUMULATION'}],result:{oee:60.005,throughput:60.005,overflowUnits:0},sensitivityWorstOee:57},b={changes:[{originTier:'ZERO'}],result:{oee:60,throughput:60,overflowUnits:0},sensitivityWorstOee:59.9};
 assert.equal(selectRobustScenarioCandidate([a,b],baseline),b);
 delete a.sensitivityWorstOee;delete b.sensitivityWorstOee;assert.equal(selectRobustScenarioCandidate([a,b],baseline),b);
 a.result.oee=60.1;assert.equal(selectRobustScenarioCandidate([a,b],baseline),a);
 a.result.overflowUnits=1;assert.equal(selectRobustScenarioCandidate([a,b],baseline),b);
});
