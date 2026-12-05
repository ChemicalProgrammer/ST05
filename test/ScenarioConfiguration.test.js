import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx={window:{},document:{documentElement:{lang:'es'}}};
vm.runInNewContext(fs.readFileSync('apps-script/ScenarioConfiguration.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1],ctx);
const api=ctx.window.STScenarioConfiguration;
const builtin=api.settings({}).selected;
const belt={tier:'MEDIUM',changes:[{equipmentId:'belt',path:'processData.geometry.lactMm',before:10000,after:39000},{equipmentId:'belt',path:'processData.accumulation.backupSensorPositionMm',after:1300}]};
const rule=(tier,min,max)=>({kind:'length',tier,min,max,enabled:true});
test('legacy cases retain physical packages and current DOE',()=>{
  assert.equal(api.settings({}).method,'DOE');
  assert.equal(api.classify(belt,builtin,{}),belt);
});
test('adjacent rules classify by added metres and preserve the installation package',()=>{
  const pack={id:'custom',rules:[rule('MEDIUM',0,10),rule('HIGH',10,null)]};
  api.validate(pack.rules);
  const [large,small]=api.variants(belt,pack,{});
  assert.equal(large.capexTier,'HIGH');assert.equal(large.tier,'MEDIUM');
  assert.equal(small.capexTier,'MEDIUM');assert.equal(small.changes[0].after,15000);assert.equal(small.changes.length,2);
  const edge={...belt,changes:[{...belt.changes[0],after:20000}]};
  assert.equal(api.classify(edge,pack,{}).capexTier,'HIGH');
  pack.rules[1].enabled=false;assert.equal(api.classify(edge,pack,{}),null);
  pack.rules[1]={...rule('HIGH',9,20)};assert.throws(()=>api.validate(pack.rules));
});
test('individual controls respect disabled rules and signed changes in display units',()=>{
  const change={tier:'ZERO',changes:[{path:'processData.accumulation.conveyorSpeedMmPerSecond',before:1000,after:700}]};
  const pack={id:'custom',rules:[{...rule('MEDIUM',.2,.4),kind:'conveyorSpeedMmPerSecond'}]};
  assert.equal(api.classify(change,pack,{}).capexTier,'MEDIUM');
  pack.rules[0].enabled=false;assert.equal(api.variants(change,pack,{}).length,0);
});

test('line design preserves reliability and rejects stale, unrelated or out-of-bounds edits',()=>{
  ctx.structuredClone=structuredClone;
  const equipment=[{id:'m',name:'Filler',nominalRatePerSecond:4,noiseProfile:{reliability:{mtbfMinutes:22,mttrMinutes:4}},
    characteristics:{plantLimits:{nominalRatePerSecond:{max:6}}}}];
  const sim={equipment};
  const c={equipmentId:'m',path:'nominalRatePerSecond',before:4,after:5};
  const apply=change=>api.applyDesign(sim,{changes:[change]});
  assert.equal(apply(c).equipment[0].nominalRatePerSecond,5);
  assert.equal(sim.equipment[0].nominalRatePerSecond,4);
  assert.deepEqual(apply(c).equipment[0].noiseProfile,equipment[0].noiseProfile);
  assert.throws(()=>apply({...c,before:3}),/STALE/);
  assert.throws(()=>apply({...c,after:7}),/límites/);
  assert.throws(()=>apply({...c,path:'noiseProfile.reliability.mtbfMinutes',before:22}),/INVALID_DESIGN/);
});

test('incomplete recovery keeps its pending verdict while applying a supported belt minimum and sensor position',()=>{
  ctx.structuredClone=structuredClone;
  const equipment=[{id:'m',name:'Machine',nominalRatePerSecond:2},{id:'belt',name:'Belt',type:'CONVEYOR',processData:{accumulation:{backupSensorPositionMm:2,speedMode:"MANUAL",conveyorSpeedMmPerSecond:600}}}];
  const sim={equipment};
  ctx.window.STLinePerformance={designProfile:()=>({points:[{id:'m',nativeRecommendedPerMinute:180}]})};
  ctx.window.STConveyorAnalysis={
    resolveProfiles(models){return {models,zones:models.map(e=>({conveyorSpeedMmPerSecond:e.processData?.accumulation.conveyorSpeedMmPerSecond,usableLengthMm:100,primeSensorPositionMm:90,backupSensorPositionMm:e.processData?.accumulation.backupSensorPositionMm}))};},
    worksheetContext(line,i){return {data:line.models[i].processData,zone:line.zones[i]};},
    recommendedSpeed(){return .8;},
    calculate(){return {profiles:[{}],geometry:{status:'NOT EVALUATED',statusReason:'Missing first-package time',lact:100,lp:10,requiredLbu:8,overflow:{partial:false},recovery:{partial:true}}};}
  };
  const ref=api.designReference(sim,null),candidate=api.applyDesign(sim,ref.group);
  assert.equal(ref.checks[0].after,'NOT EVALUATED');
  assert.equal(candidate.equipment[0].nominalRatePerSecond,3);
  assert.equal(candidate.equipment[1].processData.accumulation.backupSensorPositionMm,8);
  assert.equal(equipment[1].processData.accumulation.backupSensorPositionMm,2);
  assert.equal(candidate.equipment[1].processData.accumulation.restartToFirstPackageSeconds,undefined);
  assert.equal(candidate.equipment[1].processData.accumulation.conveyorSpeedMmPerSecond,800);
  equipment[1].processData.accumulation.conveyorSpeedMmPerSecond=950;
  assert.ok(!api.designReference(sim,null).group.changes.some(c=>c.path.endsWith('conveyorSpeedMmPerSecond')));
});

test('scenario worksheet proposes zero only for missing measurements and preserves saved choices',()=>{
  const empty={data:{accumulation:{}}};
  const measured={data:{accumulation:{restartToFirstPackageSeconds:3}}};
  ctx.window.STConveyorAnalysis={worksheetContext:line=>line,withFirstPackageSeconds:(line,seconds)=>({...line,assumed:seconds})};
  assert.equal(api.settings({}).firstPackageSeconds,0);
  assert.equal(api.settings({metadata:{scenarioPackages:{firstPackageSeconds:null}}}).firstPackageSeconds,null);
  assert.equal(api.designWorksheet(empty,0,0).assumed,0);
  assert.equal(api.designWorksheet(empty,0,2).assumed,2);
  assert.equal(api.designWorksheet(empty,0,null),empty);
  assert.equal(api.designWorksheet(measured,0,0),measured);
  assert.equal(empty.data.accumulation.restartToFirstPackageSeconds,undefined);
});

test('episode Pareto counts recovery and avoids assigning concurrent origins twice',()=>{
  const incidents=[{key:'A',startSecond:0,endSecond:5,referenceLossSeconds:5},{key:'B',startSecond:20,endSecond:25,referenceLossSeconds:5}];
  const row={seed:8,summary:{outputCount:20,idealBottleOutput:30},eventChains:{incidentCoverage:{complete:true},incidents,lossGroups:[{key:'A',seconds:5},{key:'B',seconds:5}]}};
  const samples=[0,0,20,20].map((outputCount,i)=>({outputCount,virtualSecond:i*10}));
  const sim={results:{batch:{rows:[row]},durationSeconds:30,replay:{seed:8,samples}}};
  const plan={roundMetrics:[{seed:8,idealOutput:30}],unitOfFlow:'bottles',idealOutput:30,outputCount:20};
  const pareto={causalComplete:true,incidentPolicy:'INCIDENT_ORIGIN_EXCLUSIVE_V1',chains:['A','B'].map(key=>({key,equipmentId:key,role:'TRIGGER',seconds:5}))};
  const audit=()=>api.lossAudit(sim,plan,pareto);
  assert.equal(audit().basis,'OUTPUT_WINDOWS');assert.equal(audit().causes.length,1);assert.equal(audit().causes[0].key,'B');assert.equal(audit().causes[0].units,10);
  incidents.push({key:'A',startSecond:21,endSecond:23,referenceLossSeconds:2});
  assert.equal(audit().causes.length,0);
  row.eventChains.incidentCoverage.complete=false;
  assert.equal(audit().basis,'REFERENCE_EXPOSURE');assert.equal(audit().causes[0].units,5);
});

test('feed evidence distinguishes depletion, Prime, overlapping faults and missing replay seeds',()=>{
  const history=episodes=>({failureHistory:{complete:true,fields:['startSecond','endSecond'],episodes}});
  const sample=(time,state,inventory,waiting,output)=>({virtualSecond:time,productId:'p',outputCount:output,
    equipment:[{id:'ref',availabilityState:state}],accumulationZones:[{id:'zone',inventoryUnits:inventory,waitingUnits:waiting,prime:{configured:true,latched:false}}]});
  const samples=[sample(0,'RUNNING',8,2,0),sample(5,'RUNNING',6,2,5),sample(12,'RUNNING',4,1,12),
    sample(15,'WAITING_FOR_PRIME',3,2,12),sample(20,'RUNNING',4,1,12),sample(25,'RUNNING',6,2,17)];
  const replay={seed:9,durationSeconds:30,samples,zoneDefinitions:{zone:{ownerEquipmentId:'belt',upstreamControlEquipmentId:'source',downstreamControlEquipmentId:'ref'}}};
  const row={seed:9,equipmentMetrics:{source:history([[10,20]]),ref:history([])}};
  const sim={equipment:[{id:'source'},{id:'ref'}],results:{replay,batch:{rows:[row]}}};
  const read=()=>api.feedEvidence(sim,'source','ref');
  const result=read();assert.equal(result.prime,1);assert.deepEqual([result.examples.prime.low,result.examples.prime.high,result.examples.prime.recovery],[2,5,5]);
  samples[3].accumulationZones[0].waitingUnits=0;assert.equal(read().observed,0);
  samples[3].accumulationZones[0].inventoryUnits=0;assert.equal(read().empty,1);
  row.equipmentMetrics.ref=history([[14,null]]);assert.equal(read().observed,0);
  row.seed=10;assert.equal(read(),null);
});

test('TOC scopes physical packages to the reference loss and retains coupled controls',()=>{
  const groups=['length','sensor','unrelated','reference'].map((id,i)=>({
    id,tier:i===0?'MEDIUM':'ZERO',mechanismMatches:i===0?[{relationKey:'packer-failure'}]:[],
    changes:[{equipmentId:['belt','belt','other','filler'][i],path:i===0?'processData.geometry.lactMm':'timer'}]
  }));
  const plan={referenceId:'filler',causalComplete:true,chains:[{primary:true,key:'packer-failure'}]};
  assert.equal(api.settings({metadata:{scenarioPackages:{method:'TOC'}}}).method,'TOC');
  assert.deepEqual(api.constraintScope(groups,plan,{}).map(g=>g.id),['length','sensor','reference']);
  const aggregate={referenceId:'filler',states:[{kind:'STARVATION',primary:true}]};
  assert.deepEqual(api.constraintScope(groups,aggregate,{zones:[{equipmentId:'belt',downstreamId:'filler'}]}).map(g=>g.id),['length','sensor','reference']);
  assert.equal(api.constraintScope(groups,{},{}).length,0);
});

test('TOC uses a unique active-period leader and keeps ambiguous rounds unverified',()=>{
  const round=(a,b,tied)=>({dynamicBottlenecks:{coverage:{complete:true},observedSeconds:a+b+tied,tiedSeconds:tied,
    machines:[{equipmentId:'A',soleIndicatorSeconds:a},{equipmentId:'B',soleIndicatorSeconds:b}]}});
  const diagnostics={rounds:2,eventChainRounds:[round(8,1,1),round(6,3,1)]};
  assert.equal(api.observedConstraint(diagnostics),'A');
  diagnostics.eventChainRounds[1]=round(0,9,1);
  assert.equal(api.observedConstraint(diagnostics),null);
  diagnostics.eventChainRounds.pop();
  assert.equal(api.observedConstraint(diagnostics),null);
});

test('physical study isolates flow on copies and preserves operating conditions for confirmation',()=>{
  const run={reliabilityEnabled:true,eventsEnabled:true,commands:[{id:'stop'}],plannedStops:[{}],plantCalendar:{enabled:true},rounds:5};
  const model={equipment:[{noiseProfile:{microStop:{probabilityPerMinute:.6},reliability:{mtbfMinutes:10}}}]};
  const isolated=api.flowStudyRun(run),copy=api.flowStudyModel(model);
  assert.equal(api.settings({metadata:{scenarioPackages:{method:'PHYSICAL'}}}).method,'PHYSICAL');
  assert.equal(isolated.reliabilityEnabled,false);assert.equal(isolated.commands.length,0);assert.equal(isolated.eventChainObservation,true);
  assert.equal(copy.equipment[0].noiseProfile.microStop.probabilityPerMinute,0);
  assert.equal(model.equipment[0].noiseProfile.microStop.probabilityPerMinute,.6);
  assert.equal(run.reliabilityEnabled,true);assert.equal(run.rounds,5);assert.equal(run.commands.length,1);
});
test('passage trials bracket a measured pulse, require recorded stops and respect package and plant limits',()=>{
  const path='processData.accumulation.blockedTimeDelaySeconds',unit={id:'belt',processData:{accumulation:{blockedTimeDelaySeconds:.5}},characteristics:{plantLimits:{}}};
  const sim={equipment:[unit]},zone={equipmentId:'belt',pulseConflict:true,normalPulseSeconds:310/541.5,backupTriggerCount:500,blockedDelaySeconds:.5};
  const pack={id:'custom',rules:[{kind:'blockedTimeDelaySeconds',tier:'ZERO',min:0,max:null,enabled:true}]};
  const trials=()=>api.passageTrials(sim,{zones:[zone]},pack);
  assert.deepEqual(Array.from(trials(),g=>g.changes[0].after),[.72,.51]);
  unit.characteristics.plantLimits[path]={max:.60};assert.equal(trials().length,1);
  pack.rules[0].enabled=false;assert.equal(trials().length,0);
  pack.rules[0].enabled=true;zone.backupTriggerCount=0;assert.equal(trials().length,0);
});

test('changing only the method saves packages with omitted bounds and retains finite limits',async()=>{
  const {JSDOM}=await import('jsdom');
  const dom=new JSDOM('<html lang="en"><body></body></html>',{runScripts:'outside-only'});
  try{
    const w=dom.window;
    w.structuredClone=structuredClone;
    w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    w.HTMLDialogElement.prototype.close=function(){this.open=false;};
    w.eval(fs.readFileSync('apps-script/ScenarioConfiguration.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1]);
    const rules=[{kind:'length',tier:'MEDIUM',enabled:true,min:3},{kind:'length',tier:'ZERO',enabled:true,max:3}];
    let saved;
    w.STScenarioConfiguration.open({metadata:{scenarioPackages:{packs:[{id:'lg',name:'LG',rules}],selected:'lg'}}},[],v=>{saved=v;});
    const method=w.document.querySelector('[aria-label="Method"]');method.value='PHYSICAL';method.onchange();
    await Array.from(w.document.querySelectorAll('button')).find(b=>b.textContent==='Save').onclick();
    assert.equal(saved.method,'PHYSICAL');assert.equal(saved.selected,'lg');
    assert.deepEqual(saved.packs[0].rules.map(r=>[r.min,r.max]),[[3,null],[0,3]]);
    assert.equal(w.document.querySelector('dialog').open,false);
    assert.equal(Object.hasOwn(rules[0],'max'),false);
  }finally{dom.window.close();}
});
