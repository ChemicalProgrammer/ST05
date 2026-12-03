import test from 'node:test';import assert from 'node:assert/strict';
import {scenarioFullHorizonConfirmationPlan,planScenarioConfirmation,assessScenarioConfirmation} from '../src/analysis/ScenarioSearch.js';
import {canonicalSimulationInputSignature} from '../src/simulation/SimulationProvenance.js';
import {simulateBatch} from '../src/simulation/SimulationBatch.js';
import {scenarioEvidenceInput} from './helpers/ScenarioEvidenceFixture.js';

function source({seed=91,seconds=86400,resolution='FAST',rounds=7,effectiveRuntimeTargetSeconds}={}){
 const dynamicConfig={engineId:'ST_CURRENT',durationSeconds:seconds,tickSeconds:.25,numericalResolution:resolution,seed,rounds,commands:[],...(effectiveRuntimeTargetSeconds===undefined?{}:{effectiveRuntimeTargetSeconds})};
 const simulation={id:'line',unitOfFlow:'bottles',equipment:[{id:'filler',type:'FILLER',nominalRatePerSecond:4,initialMode:'AUTO',processData:{}}],dynamicConfig};
 const summary={outputCount:2*seconds,lineOeePercent:50,lineOeePacemakerRatePerSecond:4,totalOverflowUnits:0};
 simulation.results={durationSeconds:seconds,unitOfFlow:'bottles',seed,summary,replicationStatus:{state:'COMPLETE',rounds,baseSeed:seed},
  batch:{rounds,rows:Array.from({length:rounds},(_,i)=>({seed:(seed+i)>>>0,summary:{...summary}}))},inputSignature:canonicalSimulationInputSignature({case:simulation,run:dynamicConfig})};
 return simulation;
}
function pilot(){
 const result=offset=>({durationSeconds:3600,unitOfFlow:'bottles',scenarioFidelity:'PHYSICAL_FAST_V1',throughput:100+offset,oee:50,roundMetrics:[-.05,0,.05].map((delta,i)=>({seed:500100+i,durationSeconds:3600,throughput:100+offset+(offset?delta:0),oee:50}))});
 return planScenarioConfirmation(result(0),result(1),{},{automaticBasic:true,numericalResolution:'FAST'});
}

test('full confirmation uses new paired seeds, exact original exposure and the fixed original objective without returning old baseline metrics',()=>{
 const simulation=source(),sample=pilot(),before=JSON.stringify({simulation,sample}),plan=scenarioFullHorizonConfirmationPlan(simulation,sample);
 assert(plan.ready,JSON.stringify(plan));assert.equal(plan.policy,'FULL_HORIZON_NEW_SEEDS_V1');assert.equal(plan.run.durationSeconds,86400);assert.equal(plan.run.numericalResolution,'FAST');assert.equal(plan.run.scenarioFidelity,'PHYSICAL_FAST_V1');assert.equal(plan.run.scenarioControlEvidenceVersion,1);
 assert.equal(plan.run.rounds,sample.rounds);assert.equal(plan.run.seed,91+2000003);assert.equal(plan.confirmationSeeds.length,plan.run.rounds);assert(plan.confirmationSeeds.every(seed=>!sample.pilotSeeds.includes(seed)&&!simulation.results.batch.rows.some(row=>row.seed===seed)));
 assert(plan.baselineMustBeRerun);assert.equal(plan.comparisonUsesSavedBaseline,false);assert.equal(plan.baseline,undefined);assert.equal(plan.precisionGuaranteed,false);assert.equal(plan.run.scenarioObjectiveReference.idealOutput,4*86400);
 assert.equal(plan.confirmationPlan.policy,'FIXED_SAMPLE_INDEPENDENT_CONFIRMATION');assert.equal(plan.confirmationPlan.comparisonDurationSeconds,86400);assert.equal(plan.confirmationPlan.requiredRounds,null);assert.equal(plan.confirmationPlan.plannedHalfWidth,null);assert.equal(JSON.stringify({simulation,sample}),before);
});
test('explicit prior seed collisions are skipped deterministically and legacy stage seed ranges remain excluded',()=>{
 const simulation=source(),sample=pilot();sample.pilotSeeds=[2000094,2000095,2000096];sample.confirmationSeeds=[2000097];
 const first=scenarioFullHorizonConfirmationPlan(simulation,sample),second=scenarioFullHorizonConfirmationPlan(simulation,sample);assert(first.ready);assert.deepEqual(first.confirmationSeeds,second.confirmationSeeds);assert(first.confirmationSeeds.every(seed=>!sample.pilotSeeds.includes(seed)&&!sample.confirmationSeeds.includes(seed)));
 const legacy=scenarioFullHorizonConfirmationPlan(simulation,pilot(),{seedOffset:1000003});assert(legacy.ready);assert(legacy.run.seed>=simulation.dynamicConfig.seed+1000015);
});
test('full confirmation replication allocation is capped at twelve and short finite cases keep their original length',()=>{
 const plan=scenarioFullHorizonConfirmationPlan(source({seconds:120,resolution:'BALANCED'}),pilot(),{rounds:1000});assert(plan.ready);assert.equal(plan.run.durationSeconds,120);assert.equal(plan.run.numericalResolution,'BALANCED');assert.equal(plan.run.rounds,12);assert(plan.replicationAllocationCapped);assert(plan.confirmationPlan.capped);
 assert.equal(scenarioFullHorizonConfirmationPlan(source(),pilot(),{rounds:2}).reason,'FULL_HORIZON_REPLICATION_PLAN_REQUIRED');assert.equal(scenarioFullHorizonConfirmationPlan(source(),null).reason,'FULL_HORIZON_REPLICATION_PLAN_REQUIRED');assert.equal(scenarioFullHorizonConfirmationPlan(source(),pilot(),{seedOffset:-1}).reason,'INVALID_FULL_HORIZON_SEED_OFFSET');
});
test('seed wraparound remains valid, new and reproducible',()=>{
 const simulation=source({seed:2147483640}),plan=scenarioFullHorizonConfirmationPlan(simulation,pilot());assert(plan.ready);assert(plan.run.seed>=0&&plan.run.seed<2147483647);assert.equal(new Set(plan.confirmationSeeds).size,plan.run.rounds);assert(plan.confirmationSeeds.every(seed=>!simulation.results.batch.rows.some(row=>row.seed===seed)));
});
test('missing, stale and variable-calendar source evidence cannot authorize a full confirmation plan',()=>{
 assert.equal(scenarioFullHorizonConfirmationPlan({},pilot()).ready,false);
 const stale=source();stale.equipment[0].nominalRatePerSecond=5;assert.equal(scenarioFullHorizonConfirmationPlan(stale,pilot()).reason,'EQUIPMENT_CHANGED');
 const variable=source({effectiveRuntimeTargetSeconds:3600});const plan=scenarioFullHorizonConfirmationPlan(variable,pilot());assert(!plan.ready);assert.match(plan.reason,/RUNTIME|HORIZON/);
});

function finalMeasurements(plan,{durationSeconds=plan.run.durationSeconds,fidelity=plan.run.scenarioFidelity,unitOfFlow='bottles'}={}){
 const idealRate=plan.run.scenarioObjectiveReference.idealOutput/plan.run.durationSeconds*60;
 const values=offset=>{const rows=Array.from({length:plan.run.rounds},(_,i)=>{const throughput=100+offset+(offset?(i-(plan.run.rounds-1)/2)*.01:0);return {seed:plan.run.seed+i,durationSeconds,throughput,oee:100*throughput/idealRate};});
  return {durationSeconds,unitOfFlow,scenarioFidelity:fidelity,formatSignature:plan.run.scenarioObjectiveReference.formatSignature,overflowUnits:0,oee:rows.reduce((sum,r)=>sum+r.oee/rows.length,0),throughput:100+offset,roundMetrics:rows};};
 return [values(0),values(1)];
}
test('automatic full-horizon confirmation accepts original FAST/BALANCED/PRECISE fidelity only with validated source provenance and new seeds',()=>{
 for(const resolution of ['FAST','BALANCED','PRECISE']){
  const simulation=source({resolution}),plan=scenarioFullHorizonConfirmationPlan(simulation,pilot()),values=finalMeasurements(plan),check=assessScenarioConfirmation(...values,plan.confirmationPlan);
  assert(plan.confirmationPlan.automaticBasic);assert(check.passed,JSON.stringify(check));assert(check.fullHorizonEvidence.valid);assert.equal(plan.confirmationPlan.expectedFidelity,'PHYSICAL_'+resolution+'_V1');
 }
});
test('short FAST confirmation and fabricated or incoherent full-horizon exceptions cannot bypass the precise guard',()=>{
 const plan=scenarioFullHorizonConfirmationPlan(source(),pilot()),values=finalMeasurements(plan);
 const short=structuredClone(plan.confirmationPlan);delete short.fullHorizonPolicy;delete short.fullHorizonSourceInputSignature;delete short.expectedFidelity;short.comparisonDurationSeconds=3600;
 let check=assessScenarioConfirmation(...finalMeasurements(plan,{durationSeconds:3600}),short);assert(!check.passed);assert.equal(check.reason,'BASIC_PRECISE_CONFIRMATION_REQUIRED');
 const cases=[p=>delete p.fullHorizonSourceInputSignature,p=>p.fullHorizonSourceInputSignature='{}',p=>p.expectedFidelity='PHYSICAL_BALANCED_V1',p=>p.comparisonDurationSeconds=3600,p=>p.comparisonUnitOfFlow='cases',p=>{const source=JSON.parse(p.fullHorizonSourceInputSignature);source.version='OLD';p.fullHorizonSourceInputSignature=JSON.stringify(source);}];
 for(const alter of cases){const invalid=structuredClone(plan.confirmationPlan);alter(invalid);check=assessScenarioConfirmation(...values,invalid);assert(!check.passed);assert.equal(check.reason,'BASIC_PRECISE_CONFIRMATION_REQUIRED');assert.equal(check.fullHorizonEvidence.valid,false);}
});
test('valid full-horizon provenance cannot accept mismatched fidelity, units, old source seeds or a short measurement',()=>{
 const simulation=source(),plan=scenarioFullHorizonConfirmationPlan(simulation,pilot());
 for(const options of [{durationSeconds:3600},{fidelity:'PHYSICAL_PRECISE_V1'},{unitOfFlow:'cases'}]){const check=assessScenarioConfirmation(...finalMeasurements(plan,options),plan.confirmationPlan);assert(!check.passed);assert.equal(check.reason,'BASIC_PRECISE_CONFIRMATION_REQUIRED');}
 const old=finalMeasurements(plan);old.forEach(value=>value.roundMetrics.forEach((r,i)=>r.seed=simulation.dynamicConfig.seed+i));const check=assessScenarioConfirmation(...old,plan.confirmationPlan);assert(!check.passed);assert.equal(check.fullHorizonEvidence.reason,'FULL_HORIZON_NEW_SEEDS_REQUIRED');
});
test('formatted source signatures require bottle-equivalent units and the same format schedule',async()=>{
 const simulation=scenarioEvidenceInput();simulation.unitOfFlow='units';simulation.dynamicConfig={...simulation.dynamicConfig,durationSeconds:30,numericalResolution:'FAST',seed:91,initialProductId:'a',productCatalog:[{id:'a',name:'A',bottlesPerCase:12,bottleLengthMm:20,caseLengthMm:100,equipment:{reference:{ratePerMinute:120}}}]};
 for(const e of simulation.equipment)e.processData.flowUnits={input:'BOTTLES',output:'BOTTLES'};
 const input={case:simulation,run:simulation.dynamicConfig},response=await simulateBatch(input,{summaryOnly:true});assert(response.ok,JSON.stringify(response.error));
 simulation.results={...response.result,inputSignature:canonicalSimulationInputSignature(input),replicationStatus:{state:'COMPLETE',rounds:3,baseSeed:91}};
 const plan=scenarioFullHorizonConfirmationPlan(simulation,pilot());assert(plan.ready,JSON.stringify(plan));assert.equal(plan.inputUnit,'units');assert.equal(plan.confirmationPlan.comparisonUnitOfFlow,'bottles');
 const values=finalMeasurements(plan);assert(assessScenarioConfirmation(...values,plan.confirmationPlan).passed);
 values[1].formatSignature='OTHER_FORMAT';const check=assessScenarioConfirmation(...values,plan.confirmationPlan);assert(!check.passed);assert.equal(check.fullHorizonEvidence.reason,'FULL_HORIZON_SOURCE_FORMAT_MISMATCH');
});
