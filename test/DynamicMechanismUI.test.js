import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {JSDOM} from 'jsdom';
import {createEventChainObserver,observeEventChains,snapshotEventChains} from '../src/simulation/EventChainObserver.js';
import {summarizeObservationTables} from '../src/analysis/ObservationTables.js';
import {OBSERVER_EVENT_CATALOG} from '../src/simulation/ObserverEventCatalog.js';
const source=fs.readFileSync('apps-script/MinimalMode.html','utf8');
function setup(){
 const dom=new JSDOM('<!doctype html><html lang="es"><body><div id="observations"></div></body></html>',{runScripts:'outside-only'}),w=dom.window;
 w.__ST_TEXT__=key=>key;w.STScenarioSearch={observationTables:summarizeObservationTables,eventCatalog:OBSERVER_EVENT_CATALOG};
 w.eval(source.replace(/^<script>|<\/script>\s*$/g,'').replace('return {renderSearchWorkflow,setupDiagnosisColumns','return {renderLineDiagnosis,renderDynamicBottleneckObservations,renderSearchWorkflow,setupDiagnosisColumns'));
 return {dom,w,api:w.STMinimalMode,host:w.document.getElementById('observations')};
}
function roundsFixture(){
 return [false,true].map((reverse,index)=>{
  const o=createEventChainObserver('B');
  for(let phase=0;phase<2;phase++)observeEventChains(o,{second:phase*60,tickSeconds:60,machines:[{id:'A',state:reverse?(phase?'RUNNING':'STARVED'):(phase?'RUNNING':'FAILURE')},{id:'B',state:reverse?(phase?'FAILURE':'RUNNING'):(phase?'RUNNING':'STARVED')}],zones:[]});
  return {round:index+1,seed:7+index,durationSeconds:120,eventChains:snapshotEventChains(o)};
 });
}
const simulation=()=>({id:'sim',equipment:[{id:'A',name:'Alimentador'},{id:'B',name:'Llenadora'}],results:{durationSeconds:120,replicationStatus:{state:'COMPLETE',rounds:2}}});
const diagnosis=rounds=>({language:'es',causal:null,headers:['Equipo','Observación','Tiempo','Evidencia','Solución'],rows:[],emptyMessage:'Sin hallazgos locales.',observationTables:summarizeObservationTables(rounds,{expectedRounds:2})});

test('dynamic indicator remains inside collapsed technical detail and preserves exactly two primary tables',()=>{
 const h=setup();try{
  const sim=simulation(),rounds=roundsFixture(),before=JSON.stringify({sim,rounds});h.api.renderLineDiagnosis(h.host,diagnosis(rounds),rounds,sim);
  const primary=[...h.host.querySelectorAll('table')].filter(table=>!table.closest('details'));assert.equal(primary.length,2);
  const table=h.host.querySelector('.diagnosis-dynamic-table');assert(table);assert(table.closest('.diagnosis-technical-details'));assert(!table.closest('.diagnosis-technical-details').open);assert.equal(table.tBodies[0].rows.length,2);
  assert.match(table.textContent,/Alimentador/);assert.match(table.textContent,/Reparación media/);assert.match(h.host.textContent,/no es disponibilidad ni pérdida de producción recuperable/);assert.match(h.host.textContent,/Rondas con evidencia comparable: 2\/2/);
  const a=table.querySelector('[data-equipment-id="A"]');assert.equal(a.cells[1].textContent,'1.5');assert.equal(a.cells[2].textContent,'0.5');assert.equal(a.cells[3].textContent,'1');assert.equal(a.cells[5].textContent,'2');assert.equal(table.parentNode.querySelectorAll('[role="separator"]').length,5);a.click();assert.equal(a.getAttribute('aria-selected'),'true');assert.equal(JSON.stringify({sim,rounds}),before);
 }finally{h.dom.window.close();}
});
test('old and incomplete dynamic evidence warns only within technical detail and never fabricates a dynamic table',()=>{
 const h=setup();try{
  const sim=simulation(),rounds=roundsFixture();for(const round of rounds)delete round.eventChains.dynamicBottlenecks;
  h.api.renderLineDiagnosis(h.host,diagnosis(rounds),rounds,sim);assert.equal(h.host.querySelector('.diagnosis-dynamic-table'),null);const details=h.host.querySelector('.diagnosis-technical-details');assert.match(details.textContent,/Pareto causal guardado sigue disponible/);assert.match(details.textContent,/Vuelve a ejecutar/);
  const partial=roundsFixture();partial[1].eventChains.dynamicBottlenecks.observedSeconds=20;h.api.renderLineDiagnosis(h.host,diagnosis(partial),partial,sim);assert.match(h.host.querySelector('.diagnosis-technical-details').textContent,/evidencia comparable: 1\/2/);assert.match(h.host.querySelector('.diagnosis-technical-details').textContent,/cobertura del indicador dinámico es parcial/);
  h.w.document.documentElement.lang='en';h.api.renderDynamicBottleneckObservations(h.host,rounds,sim,false);assert.match(h.host.textContent,/Rerun the base simulation/);
 }finally{h.dom.window.close();}
});
function workflowFixture(){
 const m=(id,key,relationId,role,needs=false)=>({id,relationKey:key,relationId,causeEventIds:[id],mechanism:'OWN_FAILURE_RELIABILITY',role,primary:true,needsDiscrimination:needs,factors:[{tier:'HIGH',equipmentId:'A',path:'noiseProfile.reliability.mtbfMinutes'}]});
 return {state:'RUNNING',currentId:'SCREENING',steps:[{id:'SCREENING',number:3,en:'Screen candidates',es:'Cribar candidatos',state:'RUNNING',elapsedMs:0,activeSince:0}],pareto:{coverage:.8,referenceId:'B',causalComplete:true,observedRounds:2,expectedRounds:2,totalSeconds:100,chains:[],recommendations:[],untransmittedOrigins:[],mechanisms:[m('B','A:FAILURE','R1','ORIGIN'),m('S','C:FAILURE','R4','ORIGIN'),m('X','COMPETING_ORIGINS','R3','DISCRIMINATION',true)],relationCoverage:[{relationKey:'A:FAILURE',relationId:'R1',causeEventIds:['B'],status:'FACTORS_IDENTIFIED'},{relationKey:'C:FAILURE',relationId:'R4',causeEventIds:['S'],status:'FACTORS_IDENTIFIED'},{relationKey:'COMPETING_ORIGINS',relationId:'R3',causeEventIds:['X'],status:'DISCRIMINATION_REQUIRED'},{relationKey:'NO_FACTOR',relationId:'R9',causeEventIds:['W'],status:'NO_ADMISSIBLE_FACTOR_IDENTIFIED'}]},factorCoverage:{available:true,expectedRelations:['A:FAILURE','C:FAILURE'],coveredRelations:['A:FAILURE'],budgetRelations:['C:FAILURE'],noFactorRelations:['NO_FACTOR'],unresolvedRelations:['COMPETING_ORIGINS'],discriminationRelations:['COMPETING_ORIGINS'],factorBudget:2,selectedReferenceShare:.5,reason:'FACTOR_BUDGET'},experimentalDesign:{type:'APPROXIMATE_D_OPTIMAL_PACKAGES',status:'READY',points:4,model:{rank:4,parameterCount:4,residualDf:0,estimable:true,terms:[{factors:[0]},{factors:[1]},{factors:[0,1]}]},factors:[{id:'package.0',tier:'HIGH',equipmentId:'A',changePaths:[{equipmentId:'A',path:'noiseProfile.reliability.mtbfMinutes'},{equipmentId:'A',path:'noiseProfile.reliability.mttrMinutes'}],mechanismKeys:['R1']},{id:'package.1',tier:'ZERO',equipmentId:'B',changePaths:[{equipmentId:'B',path:'sensor.delay'}],mechanismKeys:['R4']}],deferredInteractions:[{factors:[0,2],reason:'DESIGN_BUDGET_INSUFFICIENT'}]}};
}
test('workflow shows causal candidate map, deferred coverage and the actual package design without claiming recovered loss',()=>{
 const h=setup();try{
  const dialog=h.w.document.createElement('dialog');dialog.open=true;dialog.innerHTML='<section class="minimal-search-workflow"></section>';h.w.document.body.append(dialog);
  const node=(tag,text,cls)=>{const value=h.w.document.createElement(tag);if(text!==undefined&&text!==null)value.textContent=text;if(cls)value.className=cls;return value;};
  const context={window:h.w,document:h.w.document,node,local:(en,es)=>h.w.document.documentElement.lang==='es'?es:en,number:(value)=>String(value),performance:{now:()=>1000},owner:()=>simulation(),setupDiagnosisColumns:h.api.setupDiagnosisColumns};
  const helpers=source.slice(source.indexOf('  function appendTraceRow('),source.indexOf('  function activeSearchWorkflow('));
  const render=new Function(...Object.keys(context),`let traceDialog=arguments[arguments.length-1];${helpers};return renderSearchWorkflow;`)(...Object.values(context),dialog);
  const workflow=workflowFixture();workflow.pareto.policy='MECHANISM_GUIDED_DOE_V1';const before=JSON.stringify(workflow);render(workflow);const panel=dialog.querySelector('.minimal-search-workflow'),text=panel.textContent;
  assert(panel.querySelector('.minimal-mechanism-map-table'));assert.match(text,/R1 · causa B/);assert.match(text,/R4 · causa S/);assert.match(text,/Diferida: presupuesto de factores/);assert.match(text,/Prueba de discriminación en alcance/);assert.match(text,/Sin factor admisible/);assert.match(text,/no pérdida recuperada ni un escenario aprobado/);
  assert.match(text,/Respuesta primaria: producción buena\/min/);assert.match(text,/puede superar 100%/);
  const factors=panel.querySelector('.minimal-experimental-factors-table');assert.equal(factors.tBodies[0].rows.length,2);assert.match(factors.textContent,/mtbfMinutes/);assert.match(factors.textContent,/mttrMinutes/);assert.match(text,/F1 × F2/);assert.match(text,/F1 × F3/);assert.match(text,/Presupuesto de diseño insuficiente/);assert.match(text,/no efectos independientes/);assert.equal(factors.parentNode.style.position,'relative');assert.equal(JSON.stringify(workflow),before);
  h.w.document.documentElement.lang='en';render(workflow);assert.match(panel.textContent,/Deferred: factor budget/);assert.match(panel.textContent,/Approximate D-optimal package design/);
 }finally{h.dom.window.close();}
});
