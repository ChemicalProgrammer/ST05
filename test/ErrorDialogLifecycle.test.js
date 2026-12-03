import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {JSDOM} from 'jsdom';
import {renderAppsScript} from '../scripts/render-apps-script.mjs';
import {validateSimulationInput} from '../src/simulation/SimulationValidation.js';
import {normalizeFormatCatalog,mergeFormatCatalogs,resolvePackingFormats} from '../src/simulation/FormatCatalog.js';
const script=name=>fs.readFileSync('apps-script/'+name,'utf8').match(/<script>([\s\S]*)<\/script>/)[1];
const page=new JSDOM(renderAppsScript().html),markup=['header-errors','status','simulation-json-section','configuration-file','configuration-dialog'].map(id=>page.window.document.getElementById(id).outerHTML).join('')+page.window.document.getElementById('open-json-import').closest('details').outerHTML;page.window.close();
const fixture=JSON.parse(fs.readFileSync('test/fixtures/simpy-pipeline.json','utf8'));
const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
function setup(){
 const dom=new JSDOM(markup,{runScripts:'outside-only'}),w=dom.window;w.__ST_TEXT__=key=>key;w.STIcons={svg:()=>'<svg></svg>'};w.STMotion={reduced:()=>true};
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){if(!this.open)return;this.open=false;this.dispatchEvent(new w.Event('close'));};
 w.eval(script('Dialogs.html'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
 return {dom,w,d:w.document,get:id=>w.document.getElementById(id)};
}

test('validation error is available from the header after cancelling the JSON importer, retaining its trace on reopening',{timeout:5000},async()=>{
 const h=setup();try{
  const current={schema:'st-line-configuration-v1',case:{unitOfFlow:fixture.case.unitOfFlow},simulation:{id:'sim',engineConfig:{},equipment:fixture.case.equipment,dynamicConfig:{...fixture.run,durationMode:'FIXED',rounds:1}}},state={activeCase:{id:'case'},activeSimulationId:'sim'};let applied=0;
  h.w.SimulatorEngine={validateSimulationInput,normalizeFormatCatalog,mergeFormatCatalogs,resolvePackingFormats};h.w.eval(script('ConfigurationEditor.html'));h.w.STConfigurationEditor.init(state,{capture:async()=>JSON.parse(JSON.stringify(current)),apply:()=>applied++});
  h.get('edit-setup-json').click();await settle();h.get('configuration-draft').value='{broken JSON';h.get('configuration-apply').click();await settle();
  assert.equal(applied,0);h.get('configuration-close').click();assert(!h.get('configuration-dialog').open);await settle();
  for(let i=0;i<2;i++){
   h.get('header-error-button').click();await settle();const details=h.d.querySelector('.error-details-dialog');assert(details?.open);assert.match(details.querySelector('.error-detail-text').textContent,/SyntaxError/);assert.match(details.textContent,/JSON/);
   details.close();await settle();assert.equal(h.d.querySelector('.error-details-dialog'),null);
  }
 }finally{h.dom.window.close();}
});

test('external native close settles one queued dialog and allows the next error dialog to open',{timeout:5000},async()=>{
 const h=setup();try{
  const first=h.w.STDialog.open({message:'First'}),second=h.w.STDialog.open({message:'Next',error:true,details:'Exact trace'});h.d.querySelector('.message-dialog').close();
  assert.equal((await first).action,'cancel');const next=h.d.querySelector('.error-details-dialog');assert(next.open);assert.match(next.textContent,/Exact trace/);next.close();assert.equal((await second).action,'cancel');
  assert.equal(h.d.querySelectorAll('.message-dialog').length,0);
 }finally{h.dom.window.close();}
});

test('a failed dialog render releases the queue instead of leaving the header permanently blocked',{timeout:5000},async()=>{
 const h=setup();try{
  const show=h.w.HTMLDialogElement.prototype.showModal;h.w.HTMLDialogElement.prototype.showModal=function(){h.w.HTMLDialogElement.prototype.showModal=show;throw Error('Native modal failed');};
  await assert.rejects(h.w.STDialog.open({message:'Fails once'}),/Native modal failed/);
  const next=h.w.STDialog.open({message:'Recovered',error:true,details:'Full detail'});assert(h.d.querySelector('.error-details-dialog')?.open);h.d.querySelector('.error-details-dialog').close();await next;
 }finally{h.dom.window.close();}
});

test('hidden sources retain captured diagnostic details and a stale header badge clears synchronously',{timeout:5000},async()=>{
 const h=setup();try{
  const source=h.get('configuration-error');source.textContent='Import failed';h.w.STErrors.capture(source,{message:'Import failed',code:'IMPORT_TEST',stack:'Original import trace'});source.classList.add('hidden');await settle();assert.equal(h.get('header-errors').dataset.count,'1');
  h.get('header-error-button').click();await settle();assert.match(h.d.querySelector('.error-detail-text').textContent,/Original import trace/);h.d.querySelector('.error-details-dialog').close();await settle();
  source.textContent='';h.get('header-error-button').click();assert(h.get('header-errors').classList.contains('hidden'));assert.equal(h.get('header-errors').dataset.count,'0');
 }finally{h.dom.window.close();}
});
