import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
import {validateSimulationInput} from '../src/simulation/SimulationValidation.js';
import {scenarioEvidenceInput} from './helpers/ScenarioEvidenceFixture.js';

const sections=['vgraph-profile','minimal-simulation','simulation-duration-controls','simulation-event-section','simulation-playback'];
function setup(){
  const dom=new JSDOM('<!doctype html><html data-ui-mode="basic"><body><section id="minimal-equipment"></section>'+sections.map(id=>`<section id="${id}" class="fold-card equipment-configuration-missing"><button aria-expanded="false"></button><div class="fold-content" hidden inert></div></section>`).join('')+'</body></html>',{runScripts:'outside-only'});
  dom.window.SimulatorEngine={validateSimulationInput};dom.window.eval(fs.readFileSync('apps-script/LinePerformance.html','utf8').replace(/^<script>|<\/script>\s*$/g,''));
  const sim=scenarioEvidenceInput(),record={id:'case',unitOfFlow:sim.unitOfFlow,equipment:sim.equipment,simulations:[sim]};
  return {dom,sim,record,api:dom.window.STLinePerformance};
}
function expectVisible(h,visible){for(const id of sections)assert.equal(h.dom.window.document.getElementById(id).classList.contains('equipment-configuration-missing'),!visible,id);assert(!h.dom.window.document.getElementById('minimal-equipment').classList.contains('equipment-configuration-missing'));}

test('empty, incomplete and invalid lines hide both graph and simulation; corrected inputs restore them',()=>{
 const h=setup();try{
  const valid=structuredClone(h.sim.equipment);
  for(const equipment of [[],valid.slice(0,1),[valid[0],valid[2]],valid.map((e,i)=>i===0?{...e,nominalRatePerSecond:0}:e),valid.map((e,i)=>i===1?{...e,processData:{}}:e)]){
   h.sim.equipment=equipment;assert.equal(h.api.syncEquipmentSections(h.sim,h.record),false);expectVisible(h,false);
  }
  h.sim.equipment=valid;assert(h.api.syncEquipmentSections(h.sim,h.record));expectVisible(h,true);
  h.sim.equipment[1].processData.accumulation.backupSensorPositionMm=90000;assert(!h.api.syncEquipmentSections(h.sim,h.record));expectVisible(h,false);
  h.sim.equipment=valid.map(e=>structuredClone(e));h.sim.equipment[1].processData.accumulation.backupSensorPositionMm=300;assert(h.api.syncEquipmentSections(h.sim,h.record));expectVisible(h,true);
  for(const id of sections){const section=h.dom.window.document.getElementById(id);assert(section.querySelector('.fold-content').hidden);assert.equal(section.querySelector('button').getAttribute('aria-expanded'),'false');}
 }finally{h.dom.window.close();}
});

test('invalid duration, rounds, seed or calendar do not hide the controls needed to correct them',()=>{
 const h=setup();try{
  h.sim.dynamicConfig={...h.sim.dynamicConfig,durationSeconds:0,rounds:0,seed:NaN,tickSeconds:0,sampleEverySeconds:0,effectiveRuntimeTargetSeconds:999,plannedStops:[{invalid:true}],plantCalendar:{enabled:true,mode:'SCHEDULED'}};
  assert(!validateSimulationInput({case:h.record,run:h.sim.dynamicConfig}).ok);
  assert(h.api.syncEquipmentSections(h.sim,h.record));expectVisible(h,true);
 }finally{h.dom.window.close();}
});

test('live editor preview overrides saved values and inherits required model properties without mutating the case',()=>{
 const h=setup();try{
  const before=JSON.stringify(h.sim),preview=h.sim.equipment.map(({initialMode,...e})=>({...e}));
  preview[0].nominalRatePerSecond=0;assert(!h.api.syncEquipmentSections(h.sim,h.record,preview));expectVisible(h,false);assert.equal(JSON.stringify(h.sim),before);
  preview[0].nominalRatePerSecond=2;assert(h.api.syncEquipmentSections(h.sim,h.record,preview));expectVisible(h,true);assert.equal(JSON.stringify(h.sim),before);
  preview[0].name=' ';assert(!h.api.syncEquipmentSections(h.sim,h.record,preview));
 }finally{h.dom.window.close();}
});

test('switching between valid, draft and closed cases resets visibility in Basic and Advance',()=>{
 const h=setup();try{
  for(const mode of ['basic','advance']){
   h.dom.window.document.documentElement.dataset.uiMode=mode;
   assert(h.api.syncEquipmentSections(h.sim,h.record));expectVisible(h,true);
   assert(!h.api.syncEquipmentSections({equipment:[]},{id:'new'}));expectVisible(h,false);
   assert(h.api.syncEquipmentSections(h.sim,h.record));expectVisible(h,true);
   assert(!h.api.syncEquipmentSections(null,null));expectVisible(h,false);
  }
 }finally{h.dom.window.close();}
});
