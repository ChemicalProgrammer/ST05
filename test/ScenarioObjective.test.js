import test from 'node:test';
import assert from 'node:assert/strict';
import {scenarioObjectiveReference,extractScenarioObjectiveMetrics,normalizeScenarioObjective} from '../src/analysis/ScenarioObjective.js';
import {simulateBatch} from '../src/simulation/SimulationBatch.js';
import {scenarioOriginalVerificationPlan} from '../src/analysis/ScenarioSearch.js';
import {canonicalSimulationInputSignature} from '../src/simulation/SimulationProvenance.js';
import fs from 'node:fs';

const source=()=>({id:'line',unitOfFlow:'bottles',equipment:[{id:'filler',type:'FILLER',nominalRatePerSecond:10,initialMode:'AUTO',processData:{}}],dynamicConfig:{durationSeconds:100,tickSeconds:.25,seed:4,rounds:2,engineId:'ST_CURRENT'}});
function raw(output,ideal=1000,seed=4,duration=100){
 const result={durationSeconds:duration,unitOfFlow:'bottles',seed,summary:{outputCount:output,lineOeePercent:100*output/ideal,lineOeePacemakerRatePerSecond:ideal/duration,totalOverflowUnits:0}};
 return extractScenarioObjectiveMetrics(result);
}
const close=(a,b)=>assert(Math.abs(a-b)<1e-6,`${a} != ${b}`);

test('faster pacemaker keeps a fixed base denominator while retaining its lower design OEE',()=>{
 const reference=scenarioObjectiveReference(source()),base=normalizeScenarioObjective(raw(600),reference),candidate=normalizeScenarioObjective(raw(800,2000),reference);
 assert(reference.available);assert.equal(reference.idealOutput,1000);assert.equal(base.oee,60);assert.equal(candidate.designOee,40);assert.equal(candidate.oee,80);assert.equal(candidate.throughput,480);assert.equal(candidate.designIdealOutput,2000);
 assert(candidate.objectiveNormalization.available);assert.equal(candidate.objectiveNormalization.primaryResponse,'GOOD_OUTPUT_PER_MINUTE');
 const more=normalizeScenarioObjective(raw(1200,2000),reference);assert.equal(more.oee,120);assert.equal(more.designOee,60);
});

test('normalization is pure and idempotent and does not claim statistical confirmation',()=>{
 const candidate=raw(800,2000),before=JSON.stringify(candidate),reference=scenarioObjectiveReference(source()),first=normalizeScenarioObjective(candidate,reference),second=normalizeScenarioObjective(first,reference);
 assert.equal(JSON.stringify(candidate),before);assert.deepEqual(second,first);assert.equal(first.roundMetrics[0].designOee,40);assert.equal(first.objectiveNormalization.replications,1);assert.match(first.objectiveNormalization.interpretation,/does not establish statistical improvement/);
});

test('metric extraction averages every independent row rather than the representative round',()=>{
 const r={durationSeconds:100,unitOfFlow:'bottles',seed:4,summary:{outputCount:25,lineOeePercent:2.5,lineOeePacemakerRatePerSecond:10,totalOverflowUnits:8},batch:{rows:[{seed:4,summary:{outputCount:100,lineOeePercent:10,lineOeePacemakerRatePerSecond:10}},{seed:5,summary:{outputCount:300,lineOeePercent:30,lineOeePacemakerRatePerSecond:10}}],statistics:{totalOverflowUnits:{mean:6}}}};
 const metrics=extractScenarioObjectiveMetrics(r);assert.equal(metrics.outputCount,200);assert.equal(metrics.oee,20);assert.equal(metrics.throughput,120);assert.equal(metrics.idealOutput,1000);assert.equal(metrics.overflowUnits,6);assert.equal(metrics.roundMetrics.length,2);
 const comparable=normalizeScenarioObjective(metrics,metrics);assert(comparable.objectiveNormalization.available);assert.equal(comparable.oee,20);
});

test('a zero-output base remains normalizable only when its ideal is explicit',()=>{
 const base=raw(0),candidate=raw(800),normalized=normalizeScenarioObjective(candidate,base);assert(normalized.objectiveNormalization.available);assert.equal(normalized.oee,80);
 const zero=normalizeScenarioObjective(base,base);assert(zero.objectiveNormalization.available);assert.equal(zero.oee,0);
 delete base.idealOutput;delete base.roundMetrics[0].idealOutput;assert.equal(normalizeScenarioObjective(candidate,base).objectiveNormalization.reason,'MISSING_BASELINE_IDEAL_OUTPUT');
});

test('incompatible horizons, units, format schedules, missing ideals and invalid replicas cannot become comparable',()=>{
 const reference=scenarioObjectiveReference(source()),candidate=raw(500);
 for(const [alter,reason] of [[c=>{c.durationSeconds=50;},'OBJECTIVE_HORIZON_MISMATCH'],[c=>{c.unitOfFlow='cases';},'OBJECTIVE_UNIT_MISMATCH'],[c=>{c.formatSignature='different';},'OBJECTIVE_FORMAT_MISMATCH'],[c=>{delete c.formatSignature;},'OBJECTIVE_FORMAT_MISMATCH'],[c=>{c.roundMetrics.push({...c.roundMetrics[0]});},'DUPLICATE_OBJECTIVE_SEEDS'],[c=>{c.roundMetrics[0].durationSeconds=50;},'OBJECTIVE_REPLICATION_MISMATCH'],[c=>{c.roundMetrics[0].throughput=999;},'INVALID_OBJECTIVE_OUTPUT']]){
  const c=structuredClone(candidate);alter(c);const result=normalizeScenarioObjective(c,reference);assert(!result.objectiveNormalization.available);assert.equal(result.objectiveNormalization.reason,reason);
 }
 const noIdeal={...reference,idealOutput:null};assert.equal(normalizeScenarioObjective(candidate,noIdeal).objectiveNormalization.reason,'MISSING_BASELINE_IDEAL_OUTPUT');
});

test('fixed reference applies the same installed maximum projection as the physical engine',()=>{
 const simulation=source();simulation.equipment[0].processData.equipment={maximumSpeedBpm:300};
 assert.equal(scenarioObjectiveReference(simulation).idealOutput,500);
 const nominal=scenarioObjectiveReference(simulation,{...simulation.dynamicConfig,machineMaximumSpeedEnabled:false});assert.equal(nominal.idealOutput,1000);
 assert.equal(scenarioObjectiveReference(simulation,{...simulation.dynamicConfig,effectiveRuntimeTargetSeconds:80}).reason,'VARIABLE_CALENDAR_RUNTIME_TARGET');
});

function productInput(){
 const machine=(id,type,rate)=>({id,name:id,type,nominalRatePerSecond:rate,initialMode:'AUTO',processData:{flowUnits:{input:'BOTTLES',output:'BOTTLES'}}});
 const belt={...machine('belt','CONVEYOR',3),processData:{flowUnits:{input:'BOTTLES',output:'BOTTLES'},accumulation:{usableLengthMm:1000,productLengthMm:20,productPitchMm:30,gapMm:10,conveyorSpeedMmPerSecond:500,primeSensorPositionMm:900,backupSensorPositionMm:100,backupRestartPositionMm:200,upstreamStopResponseSeconds:0,bottlesDischargedAtStop:0,downstreamRampUpSeconds:0}}};
 const equipment=[machine('filler','FILLER',2),belt,machine('sink','CUSTOM',5)];
 const products=[{id:'a',name:'A',bottlesPerCase:12,bottleLengthMm:20,caseLengthMm:100,equipment:{filler:{ratePerMinute:120}}},{id:'b',name:'B',bottlesPerCase:6,bottleLengthMm:30,caseLengthMm:120,equipment:{filler:{ratePerMinute:240}}}];
 return {case:{id:'formats',unitOfFlow:'units',equipment},run:{engineId:'ST_CURRENT',durationSeconds:100,tickSeconds:.25,sampleEverySeconds:5,seed:7,rounds:2,reliabilityEnabled:false,productCatalog:products,initialProductId:'a',plannedStops:[{category:'changeoverMinutes',startSeconds:40,endSeconds:50,targetProductId:'b'}]}};
}

test('format schedule reference matches the physical weighted ideal including the changeover stop',async()=>{
 const input=productInput(),simulation={...input.case,dynamicConfig:input.run},reference=scenarioObjectiveReference(simulation);
 assert(reference.available,JSON.stringify(reference));assert.equal(reference.unitOfFlow,'bottles');assert.equal(reference.idealOutput,300);
 const response=await simulateBatch(input,{summaryOnly:true});assert(response.ok,JSON.stringify(response.error));const metrics=extractScenarioObjectiveMetrics(response.result);
 close(metrics.idealOutput,reference.idealOutput);assert.equal(metrics.formatSignature,reference.formatSignature);
 const normalized=normalizeScenarioObjective(metrics,reference);assert(normalized.objectiveNormalization.available,JSON.stringify(normalized.objectiveNormalization));close(normalized.oee,metrics.oee);
 // Changing the calendar does not silently use the same objective context.
 const changed=scenarioObjectiveReference(simulation,{...input.run,plannedStops:[{category:'changeoverMinutes',startSeconds:20,endSeconds:30,targetProductId:'b'}]});assert.notEqual(changed.formatSignature,reference.formatSignature);assert.equal(normalizeScenarioObjective(metrics,changed).objectiveNormalization.reason,'OBJECTIVE_FORMAT_MISMATCH');
});

test('disabled changeovers retain the initial format and objective and leave source inputs unchanged',()=>{
 const input=productInput(),simulation={...input.case,dynamicConfig:input.run},before=JSON.stringify(simulation),run={...input.run,eventsEnabled:false};
 const reference=scenarioObjectiveReference(simulation,run);assert(reference.available);assert.equal(reference.idealOutput,200);assert.equal(JSON.stringify(simulation),before);
});

test('saved full-horizon verification keeps the source average and provides a fixed reference for a pace upgrade',async()=>{
 const input=productInput(),simulation={...input.case,dynamicConfig:input.run},response=await simulateBatch(input,{summaryOnly:true});assert(response.ok);
 simulation.results={...response.result,inputSignature:canonicalSimulationInputSignature(input),replicationStatus:{state:'COMPLETE',rounds:2,baseSeed:7}};
 const plan=scenarioOriginalVerificationPlan(simulation);assert(plan.ready,JSON.stringify(plan));assert(plan.baseline.objectiveNormalization.available);assert.equal(plan.run.scenarioObjectiveReference.idealOutput,300);assert.equal(plan.inputUnit,'units');assert.equal(plan.baseline.unitOfFlow,'bottles');
 close(plan.baseline.throughput,response.result.batch.rows.reduce((sum,row)=>sum+row.summary.outputCount/100*60/2,0));
 const upgraded=structuredClone(input);upgraded.run.productCatalog=upgraded.run.productCatalog.map(product=>({...product,equipment:{...product.equipment,filler:{ratePerMinute:300}}}));
 const candidate=await simulateBatch(upgraded,{summaryOnly:true});assert(candidate.ok);const normalized=normalizeScenarioObjective(extractScenarioObjectiveMetrics(candidate.result),plan.run.scenarioObjectiveReference);
 assert(normalized.objectiveNormalization.available);close(normalized.oee,100*normalized.outputCount/300);assert.equal(normalized.designOee,extractScenarioObjectiveMetrics(candidate.result).oee);
});

test('ScenarioExplorer caches physical raw output and normalizes fresh copies for each fixed reference',async()=>{
 const client=fs.readFileSync('apps-script/ScenarioExplorer.html','utf8'),evaluateCode=client.slice(client.indexOf('  async function evaluate('),client.indexOf('  // Shared limit policy'));
 const validityCode=client.slice(client.indexOf('  function validMetrics('),client.indexOf('  function saveMeasurement('));
 const readinessCode=client.slice(client.indexOf('  function zeroEngineReady('),client.indexOf('  function enabledProject('));
 const sim=source(),reference=scenarioObjectiveReference(sim),model=structuredClone(sim);model.equipment[0].nominalRatePerSecond=20;
 const summaryCache=new Map(),baselineCache=new Map(),saved=[];let runs=0;
 const unused=()=>{throw Error('This cache test does not run factor selection.');};
 const api={normalizeObjective:normalizeScenarioObjective,objectiveReference:scenarioObjectiveReference,objectiveMetrics:extractScenarioObjectiveMetrics,settingsSignature:()=>JSON.stringify(['SCENARIO_SEARCH_MECHANISM_EXPOSURE_V7',{}]),zeroAllowed:()=>false,zeroOFAT:unused,mechanismPlan:unused,designMechanisms:unused};
 const context={window:{STScenarioSearch:api},STScenarioSearch:api,STScenarios:{apply:s=>s},SimulatorEngine:{validateSimulationInput:()=>({ok:true}),inputSignature:canonicalSimulationInputSignature,simulateBatch:async input=>{runs++;assert(!('scenarioObjectiveReference' in input.run),'comparison metadata must stay outside the physical input/cache signature');return {ok:true,result:{durationSeconds:100,seed:4,unitOfFlow:'bottles',summary:{outputCount:800,lineOeePercent:40,lineOeePacemakerRatePerSecond:20,totalOverflowUnits:0}}};}},allowedChange:()=>true,config:s=>s.dynamicConfig,summaryCache,baselineCache,caseProvider:()=>null,metric:extractScenarioObjectiveMetrics,summarizeConveyorLoss:()=>null,rememberMetrics:(key,value)=>summaryCache.set(key,value),saveMeasurement:(_s,_key,value)=>saved.push(value),evaluationWarnings:()=>[]};
 const evaluate=new Function(...Object.keys(context),validityCode+readinessCode+evaluateCode+'return evaluate;')(...Object.values(context));
 const first=await evaluate(model,[],()=>false,0,{...sim.dynamicConfig,rounds:1,scenarioObjectiveReference:reference},undefined,true,undefined,'HIGH');
 assert.equal(first.oee,80);assert.equal(first.designOee,40);assert.equal(saved[0].oee,40);assert.equal(saved[0].roundMetrics[0].oee,40);assert.equal(saved[0].objectiveNormalization,undefined);
 const otherReference={...reference,idealOutput:2000};
 const second=await evaluate(model,[],()=>false,0,{...sim.dynamicConfig,rounds:1,scenarioObjectiveReference:otherReference},undefined,true,undefined,'HIGH');
 assert.equal(second.oee,40);assert.equal(second.designOee,40);assert.equal(runs,1);assert.equal(saved[0].oee,40);
});

test('comparison-only references do not alter a physical simulation signature',()=>{
 const simulation=source(),input={case:simulation,run:simulation.dynamicConfig};
 assert.equal(canonicalSimulationInputSignature(input),canonicalSimulationInputSignature({...input,run:{...input.run,scenarioObjectiveReference:scenarioObjectiveReference(simulation)}}));
});
