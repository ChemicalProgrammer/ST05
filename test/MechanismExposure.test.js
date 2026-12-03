import test from 'node:test';
import assert from 'node:assert/strict';
import {recommendedMechanismExposure,combinedScenarioSearchPlan,scenarioSearchRun,planScenarioConfirmation,scenarioSearchSettingsSignature,planScenarioFinalistRanking} from '../src/analysis/ScenarioSearch.js';

function line(){return {dynamicConfig:{durationSeconds:86400,rounds:7,seed:91,eventsEnabled:false},equipment:[
 {id:'unscrambler',type:'CUSTOM',noiseProfile:{reliability:{mtbfMinutes:37.6,mttrMinutes:17.26}}},
 {id:'rare',type:'CUSTOM',noiseProfile:{reliability:{mtbfMinutes:1000,mttrMinutes:100}}}
],results:{batch:{equipmentStatistics:{unscrambler:{failureCount:{mean:20},failureSeconds:{mean:20712}}}}}};}

test('screening observes the selected slow mechanism with recorded calendar frequency and explicit approximation limits',()=>{
 const simulation=line(),before=JSON.stringify(simulation);
 const plan=recommendedMechanismExposure(simulation,{priorityEquipmentIds:['unscrambler'],resolution:'FAST'});
 assert.equal(plan.seconds,4500);assert(plan.seconds>17.26*60*3);assert.equal(plan.observedMechanisms.length,1);
 assert.equal(plan.observedMechanisms[0].eventRateBasis,'OBSERVED_BASE_CALENDAR_COUNT');assert(plan.observedMechanisms[0].expectedCalendarEpisodesPerReplication>=1);
 assert.equal(plan.initialStatePolicy,'PRESERVE_SOURCE_STARTUP_AND_INVENTORY');assert.equal(plan.warmupApplied,false);assert(plan.fullHorizonRequiredForApproval);assert.equal(JSON.stringify(simulation),before);
});
test('in the absence of observed episodes the MTBF clock is not mislabeled as calendar evidence',()=>{
 const simulation=line();delete simulation.results;
 const plan=recommendedMechanismExposure(simulation,{priorityEquipmentIds:['unscrambler']});
 assert.equal(plan.seconds,3300);assert.equal(plan.observedMechanisms[0].eventRateBasis,'MODELED_RENEWAL_APPROXIMATION');assert.match(plan.interpretation,/productive-time failure clocks/);
});
test('rare mechanisms and short finite cases are bounded and report limited exposure rather than fabricated certainty',()=>{
 const simulation=line(),rare=recommendedMechanismExposure(simulation,{priorityEquipmentIds:['rare']});
 assert.equal(rare.seconds,7200);assert(rare.exposureLimited);assert.equal(rare.status,'EXPOSURE_TARGET_LIMITED');
 const short=recommendedMechanismExposure({...simulation,dynamicConfig:{...simulation.dynamicConfig,durationSeconds:120}},{priorityEquipmentIds:['rare']});
 assert.equal(short.seconds,120);assert(short.exposureLimited);
 const final=recommendedMechanismExposure(simulation,{phase:'CONFIRMATION',priorityEquipmentIds:['rare']});assert.equal(final.seconds,86400);assert.equal(final.status,'ORIGINAL_HORIZON');
});
test('resolution increases mechanism exposure while larger windows reduce candidate allocation within the original time budget',()=>{
 const simulation=line(),plans=['FAST','BALANCED','PRECISE'].map(resolution=>combinedScenarioSearchPlan(simulation.dynamicConfig,simulation.equipment,resolution,{priorityEquipmentIds:['unscrambler'],results:simulation.results,requiredDesignPoints:16}));
 assert(plans[0].explorationRun.durationSeconds<plans[1].explorationRun.durationSeconds);assert(plans[1].explorationRun.durationSeconds<plans[2].explorationRun.durationSeconds);
 assert.deepEqual(plans.map(p=>p.maxCandidates),[16,16,16]);assert.deepEqual(plans.map(p=>p.maxExplorationMs),[120000,300000,600000]);
 assert(plans.every(p=>p.finalConfirmationRun.durationSeconds===86400));assert(plans.every(p=>p.confirmationRun.durationSeconds<86400));assert(plans.every(p=>p.fullHorizonRequiredForApproval));
 const insufficient=combinedScenarioSearchPlan(simulation.dynamicConfig,simulation.equipment,'FAST',{priorityEquipmentIds:['unscrambler'],requiredDesignPoints:32});assert.equal(insufficient.maxCandidates,24);assert(insufficient.experimentalBudgetLimited);
});
test('independent study runs use the same priority contract and retain the exact original horizon for validation',()=>{
 const simulation=line(),settings={automaticBasic:true,numericalResolution:'FAST'},context={priorityEquipmentIds:['unscrambler'],results:simulation.results};
 const screen=scenarioSearchRun(simulation.dynamicConfig,'MEDIUM',false,3,settings,simulation.equipment,context);
 const validation=scenarioSearchRun(simulation.dynamicConfig,'MEDIUM','validation',3,settings,simulation.equipment,context),original=scenarioSearchRun(simulation.dynamicConfig,'MEDIUM','original',3,settings,simulation.equipment,context);
 assert.equal(screen.durationSeconds,4500);assert(validation.durationSeconds<86400);assert.equal(original.durationSeconds,86400);assert.equal(validation.scenarioFidelity,'PHYSICAL_PRECISE_V1');assert(validation.fullHorizonRequiredForApproval);
 assert.equal(screen.mechanismExposure.observedMechanisms.length,1);assert.match(scenarioSearchSettingsSignature(settings),/MECHANISM_EXPOSURE_V7/);
});
test('combined and independent final descriptors preserve source fidelity and announce only provisional new seed allocation',()=>{
 const simulation=line(),run={...simulation.dynamicConfig,numericalResolution:'FAST'};
 const combined=combinedScenarioSearchPlan(run,simulation.equipment,'PRECISE',{priorityEquipmentIds:['unscrambler']});
 const independent=planScenarioFinalistRanking(run,'MEDIUM',2,{searchSettings:{automaticBasic:true,numericalResolution:'PRECISE'},equipment:simulation.equipment,priorityEquipmentIds:['unscrambler']});
 for(const plan of [combined,independent]){const final=plan.finalConfirmationRun;assert.equal(final.durationSeconds,run.durationSeconds);assert.equal(final.numericalResolution,'FAST');assert.equal(final.scenarioFidelity,'PHYSICAL_FAST_V1');assert.equal(final.seed,run.seed+2000003);assert.equal(final.rounds,null);assert(final.provisional&&final.requiresFullConfirmationPlan&&final.roundsPendingPilot&&final.seedCollisionCheckPending);}
});
test('scheduled changes preserve full exposure even in a fast diagnostic allocation',()=>{
 const simulation=line();simulation.dynamicConfig={...simulation.dynamicConfig,eventsEnabled:true,commands:[{}]};
 const plan=recommendedMechanismExposure(simulation,{priorityEquipmentIds:['unscrambler']});assert.equal(plan.seconds,86400);assert.equal(plan.status,'SCHEDULED_FULL_HORIZON');
});
function pilot(deltas){
 const result=values=>({durationSeconds:3600,unitOfFlow:'bottles',scenarioFidelity:'PHYSICAL_FAST_V1',throughput:values.reduce((a,b)=>a+b,0)/values.length,oee:50,roundMetrics:values.map((throughput,i)=>({seed:i+11,durationSeconds:3600,throughput,oee:50}))});
 return [result(deltas.map(()=>100)),result(deltas.map(d=>100+d))];
}
test('confirmation sample size is pilot-based with resolution-specific caps, not a fixed six or unlimited thousands',()=>{
 const low=pilot([1,1.0001,.9999]),high=pilot([1,80,-70]);
 const precise=planScenarioConfirmation(...low,{}, {automaticBasic:true,numericalResolution:'FAST'});assert.equal(precise.rounds,3);assert.equal(precise.status,'PLANNED');
 for(const [resolution,cap] of [['FAST',6],['BALANCED',9],['PRECISE',12]]){
  const plan=planScenarioConfirmation(...high,{replications:{maximum:10000}},{automaticBasic:true,numericalResolution:resolution});
  assert(plan.capped);assert.equal(plan.rounds,cap);assert.equal(plan.basicReplicationCap,cap);assert.equal(plan.status,'PRECISION_TARGET_EXCEEDS_CAP');
 }
});
