import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
import {scenarioSearchSettings,scenarioSearchSettingsSignature,scenarioSearchRun,planScenarioConfirmation} from '../src/analysis/ScenarioSearch.js';

const source=fs.readFileSync('apps-script/MinimalMode.html','utf8');
function harness(){
  const ids=['minimal-equipment','vgraph-profile','minimal-simulation','minimal-diagnosis','minimal-optimization'];
  const dom=new JSDOM('<!doctype html>'+ids.map(id=>`<section id="${id}"><h3 class="subsection-heading-title">Step</h3></section>`).join('')+`<input id="minimal-duration" type="number" value="8" required><input id="minimal-rounds" type="number" value="3" required><button id="minimal-run"></button><button id="minimal-search"></button><span id="minimal-scenario-resolution-label"></span><select id="minimal-scenario-resolution"><option>FAST</option><option>BALANCED</option><option>PRECISE</option></select>`);
  const w=dom.window,el=id=>w.document.getElementById(id),frames=[],scrolls=[];
  let locked=false,valid=true,observer=true,key='case|sim';
  const sim={id:'sim',equipment:[{},{}],dynamicConfig:{},whatIf:{evaluations:[]}};
  const state={activeCase:{id:'case',metadata:{}},saving:false};
  w.SimulatorEngine={validateSimulationInput:()=>({ok:valid})};w.STSettings={observationResultReady:()=>observer};
  w.STIcons={svg:name=>`<svg data-icon="${name}"></svg>`};w.requestAnimationFrame=callback=>frames.push(callback);w.matchMedia=()=>({matches:false});
  el('minimal-optimization').scrollIntoView=options=>scrolls.push(options);
  const node=(tag,text,cls)=>{const element=w.document.createElement(tag);if(text)element.textContent=text;if(cls)element.className=cls;return element;};
  const context={setTimeout:fn=>frames.push(fn),jointOptimization:false,result:()=>sim.results,window:w,document:w.document,state,el,node,reviewRequired:()=>false,busy:()=>locked,sourceSignature:()=> 'signature',ownerKey:()=>key,isMinimal:()=>true,expandForAction:()=>{},progress:()=>{},completedOutcome:o=>o.status==='NO_ELIGIBLE_TARGETS',ownedScenarioResult:(e,_sim,tiers)=>tiers.includes(e.tier)};
  const helper=source.slice(source.indexOf('  function inputReady('),source.indexOf('  function sync(current)'));
  const api=new Function(...Object.keys(context),`let guidedRun=null,runProgress=0;const tiers=['ZERO','MEDIUM','HIGH'];`+helper+`return {syncGuidance,inputReady,begin(previous){guidedRun={key:ownerKey(),previous};},cancel(){guidedRun=null;}};`)(...Object.values(context));
  return {dom,w,el,sim,state,api,frames,scrolls,lock:v=>locked=v,valid:v=>valid=v,key:v=>key=v};
}
test('Basic shows completed and pending steps and highlights only the available next action',()=>{
  const h=harness();try{
    h.api.syncGuidance(h.sim,null,false,false,false);
    assert(h.el('minimal-run').classList.contains('minimal-next-step'));
    assert.equal(h.el('minimal-equipment').querySelector('.minimal-step-state').dataset.complete,'true');
    assert.equal(h.el('minimal-equipment').querySelector('svg').dataset.icon,'checkCircle');
    h.valid(false);h.api.syncGuidance(h.sim,null,false,false,false);
    assert(!h.el('minimal-run').classList.contains('minimal-next-step'));
    assert.equal(h.el('minimal-equipment').querySelector('.minimal-step-state').dataset.complete,'false');
    assert.equal(h.el('minimal-equipment').querySelector('svg').dataset.icon,'warning');
    h.valid(true);h.api.syncGuidance(h.sim,{},false,true,false);
    assert(h.el('minimal-search').classList.contains('minimal-next-step'));
    assert(!h.el('minimal-run').classList.contains('minimal-next-step'));
    h.lock(true);h.api.syncGuidance(h.sim,{},true,true,false);
    assert(!h.el('minimal-search').classList.contains('minimal-next-step'));
    h.lock(false);h.sim.whatIf.evaluations=['ZERO','MEDIUM','HIGH'].map(tier=>({tier,sourceSignature:'signature',status:'NO_ELIGIBLE_TARGETS'}));
    h.api.syncGuidance(h.sim,{},false,true,true);
    assert.equal(h.el('minimal-optimization').querySelector('.minimal-step-state').dataset.complete,'true');
    assert(!h.el('minimal-search').classList.contains('minimal-next-step'));
  }finally{h.dom.window.close();}
});
test('completion scroll happens once after all rounds and never on restore, cancellation or an owner change',()=>{
 const h=harness();try{
  const previous={},completed=h.sim.results={};
  Object.defineProperty(h.w.document,"hidden",{value:false});
  h.api.syncGuidance(h.sim,completed,false,true,false);assert.equal(h.frames.length,0);
  h.api.begin(previous);h.api.syncGuidance(h.sim,completed,true,true,false);assert.equal(h.frames.length,0);
  h.api.syncGuidance(h.sim,completed,false,true,false);assert.equal(h.frames.length,1);
  h.frames.shift()();assert.equal(h.scrolls.length,1);
  h.api.syncGuidance(h.sim,completed,false,true,false);assert.equal(h.frames.length,0);
  h.api.begin(previous);h.api.cancel();h.api.syncGuidance(h.sim,completed,false,true,false);assert.equal(h.frames.length,0);
  h.api.begin(previous);h.key('other');h.api.syncGuidance(h.sim,completed,false,true,false);assert.equal(h.frames.length,0);
 }finally{h.dom.window.close();}
});
test('Basic search resolution affects physical pilot runs and preserves precise final confirmation',()=>{
 const run={durationSeconds:3600,seed:17,reliabilityEnabled:false};
 const signatures=new Set();
 for(const resolution of ['FAST','BALANCED','PRECISE']){
  const settings=scenarioSearchSettings({automaticBasic:true,numericalResolution:resolution});
  const pilot=scenarioSearchRun(run,'MEDIUM',false,3,settings,[]);
  const confirmation=scenarioSearchRun(run,'MEDIUM','validation',6,settings,[]);
  assert.equal(pilot.numericalResolution,resolution);assert.equal(pilot.scenarioFidelity,`PHYSICAL_${resolution}_V1`);
  assert.equal(confirmation.numericalResolution,'PRECISE');assert.equal(confirmation.scenarioFidelity,'PHYSICAL_PRECISE_V1');
  assert.equal(pilot.seed,17);signatures.add(scenarioSearchSettingsSignature(settings));
  const base={scenarioFidelity:pilot.scenarioFidelity,durationSeconds:900,unitOfFlow:'bottles',oee:50,throughput:100,roundMetrics:[{seed:1,oee:49,throughput:98},{seed:2,oee:50,throughput:100},{seed:3,oee:51,throughput:102}]};
  const candidate=structuredClone(base);candidate.throughput=105;candidate.roundMetrics.forEach(row=>row.throughput+=5);
  const plan=planScenarioConfirmation(base,candidate,{}, {automaticBasic:true});
  assert.notEqual(plan.status,'BASIC_PHYSICAL_PILOT_REQUIRED');
 }
 assert.equal(signatures.size,3);
});
