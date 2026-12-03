import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {JSDOM} from 'jsdom';
import {simulatedEvidence} from './helpers/ScenarioEvidenceFixture.js';
import {scenarioControlDiagnostics} from '../src/analysis/ScenarioSearch.js';
import {prioritizeScenarioLosses} from '../src/analysis/ScenarioOptimization.js';
import {createEventChainObserver,observeEventChains,snapshotEventChains} from '../src/simulation/EventChainObserver.js';
import {OBSERVER_EVENT_CATALOG,OBSERVER_EVENT_CATALOG_VERSION} from '../src/simulation/ObserverEventCatalog.js';
const script=name=>fs.readFileSync('apps-script/'+name,'utf8').replace(/^<script>|<\/script>\s*$/g,'');
const plain=o=>JSON.parse(JSON.stringify(o));
function setup(){
 const dom=new JSDOM('<!doctype html><html lang="es"><body>'+fs.readFileSync('apps-script/MinimalWorkspace.html','utf8')+'</body></html>',{runScripts:'outside-only'}),w=dom.window;
 w.__ST_TEXT__=key=>key;w.STScenarioSearch={controlDiagnostics:scenarioControlDiagnostics,prioritizeLosses:prioritizeScenarioLosses,eventCatalog:OBSERVER_EVENT_CATALOG,eventCatalogVersion:OBSERVER_EVENT_CATALOG_VERSION};
 w.eval(script('MinimalMode.html').replace('return {renderSearchWorkflow,setupDiagnosisColumns','return {syncDiagnosis,renderLineDiagnosis,setObservationState(value){state=value;},renderSearchWorkflow,setupDiagnosisColumns'));
 w.eval(script('Settings.html'));
 return {dom,w,d:w.document,api:w.STMinimalMode,settings:w.STSettings};
}
function simWithChain(){
 const o=createEventChainObserver('R');
 const tick=(t,a,r)=>observeEventChains(o,{second:t,tickSeconds:1,machines:[{id:'A',state:a},{id:'R',state:r}],zones:[{id:'belt',equipmentId:'belt',upstreamId:'A',downstreamId:'R',emptyGate:true,blockedGate:false}]});
 tick(0,'FAILURE','STARVED');tick(1,'RUNNING','STARVED');tick(2,'RUNNING','STARVED');tick(3,'RUNNING','RUNNING');tick(4,'RUNNING','STARVED');
 const chain=snapshotEventChains(o);
 return {id:'sim',equipment:[{id:'A',name:'Alimentador',type:'CUSTOM'},{id:'belt',name:'Conveyor',type:'CONVEYOR'},{id:'R',name:'Referencia',type:'FILLER'}],dynamicConfig:{},results:{durationSeconds:5,seed:7,summary:{lineOeePacemakerEquipmentId:'R'},equipmentMetrics:{R:{starvedSeconds:4}},replicationStatus:{state:'COMPLETE',rounds:1},eventChains:chain}};
}

test('Observations is enabled directly after Simulation and appears only for complete available results',async()=>{
 const h=setup();try{
  const sim=await simulatedEvidence(),record={id:'case',simulations:[sim]};h.api.setObservationState({activeCase:record});
  assert.equal(h.d.getElementById('minimal-simulation').nextElementSibling.id,'minimal-diagnosis');
  assert.match(script('MinimalMode.html'),/showBasicDiagnosis=true/);
  h.api.syncDiagnosis(sim,true);assert(!h.d.getElementById('minimal-diagnosis').hidden);assert.equal(h.d.querySelector('#minimal-diagnosis-title button').textContent,'Observaciones');
  assert(h.d.querySelector('.diagnosis-causal-table'));assert(h.d.querySelector('.diagnosis-history-table'));assert(h.d.querySelector('.diagnosis-local-table'));
  h.api.syncDiagnosis(sim,false);assert(h.d.getElementById('minimal-diagnosis').hidden);assert.equal(h.d.getElementById('minimal-diagnosis-observations').childElementCount,0);
  sim.results.replicationStatus.state='CALCULATING';h.api.syncDiagnosis(sim,true);assert(h.d.getElementById('minimal-diagnosis').hidden);
  sim.results.replicationStatus.state='COMPLETE';h.api.syncDiagnosis(sim,true);assert(!h.d.getElementById('minimal-diagnosis').hidden);
  h.d.documentElement.lang='en';h.api.syncDiagnosis(sim,true);assert.equal(h.d.querySelector('#minimal-diagnosis-title button').textContent,'Observations');assert.match(h.d.querySelector('.diagnosis-causal-table').textContent,/First experiments/);
 }finally{h.dom.window.close();}
});

test('causal table prioritizes a short origin by transmitted reference loss and retains unknown intervals without double counting',()=>{
 const h=setup();try{
  const sim=simWithChain(),data=h.settings.conveyorObservationExport(sim,{id:'case'}),summary=data.diagnosisTable.causal;
  assert(summary.complete);assert.equal(summary.totalReferenceSeconds,4);assert.equal(summary.rows.length,2);
  assert.equal(summary.rows[0].originSeconds,1);assert.equal(summary.rows[0].referenceSeconds,3);assert.match(summary.rows[0].relationship,/Alimentador → Referencia/);assert.match(summary.rows[0].relationship,/persistente/);assert.equal(summary.rows[1].key,'UNRESOLVED');assert.equal(summary.rows[1].originSeconds,null);assert.equal(summary.rows.reduce((n,r)=>n+r.referenceSeconds,0),4);
  assert.equal(data.rounds[0].eventChains.history.length,sim.results.eventChains.history.length);
  const host=h.d.getElementById('minimal-diagnosis-observations');h.api.renderLineDiagnosis(host,data.diagnosisTable,data.rounds,sim);assert.match(host.textContent,/no causas demostradas/);assert.match(host.textContent,/Origen sin resolver/);assert.equal(host.querySelector('.diagnosis-causal-table tbody').rows.length,2);
  host.querySelector('.diagnosis-causal-table tbody tr').click();assert.equal(host.querySelector('.diagnosis-causal-table tbody tr').getAttribute('aria-selected'),'true');
 }finally{h.dom.window.close();}
});

test('exports retain separate per-seed temporal histories and never substitute a representative round for missing causal evidence',async()=>{
 const h=setup();try{
  const sim=await simulatedEvidence(),data=h.settings.conveyorObservationExport(sim,{id:'case'});
  assert.equal(data.rounds.length,3);assert(data.diagnosisTable.causal.complete);
  for(let i=0;i<3;i++){assert.equal(data.rounds[i].seed,sim.results.batch.rows[i].seed);assert.deepEqual(plain(data.rounds[i].eventChains),plain(sim.results.batch.rows[i].eventChains));}
  delete sim.results.batch.rows[1].eventChains;const partial=h.settings.conveyorObservationExport(sim,{id:'case'});
  assert(!partial.diagnosisTable.causal.complete);assert.equal(partial.diagnosisTable.causal.observedRounds,2);
  const host=h.d.getElementById('minimal-diagnosis-observations');h.api.renderLineDiagnosis(host,partial.diagnosisTable,partial.rounds,sim);assert.match(host.textContent,/Vuelve a ejecutar/);assert.equal(host.querySelector('.diagnosis-causal-table'),null);assert(host.querySelector('.diagnosis-local-table'));
 }finally{h.dom.window.close();}
});

test('history rendering is bounded, warns about saved coverage and leaves source results intact',()=>{
 const h=setup();try{
  const sim=simWithChain(),row=sim.results.eventChains.history[0];sim.results.eventChains.history=Array.from({length:128},(_,i)=>({...row,startSecond:i,endSecond:i+1}));sim.results.eventChains.historyTruncated=true;
  const before=JSON.stringify(sim),data=h.settings.conveyorObservationExport(sim,{id:'case'}),host=h.d.getElementById('minimal-diagnosis-observations');h.api.renderLineDiagnosis(host,data.diagnosisTable,data.rounds,sim);
  assert.equal(host.querySelector('.diagnosis-history-table tbody').rows.length,50);assert.match(host.textContent,/50 de 128/);assert.match(host.textContent,/los totales siguen cubriendo/);assert.equal(JSON.stringify(sim),before);
 }finally{h.dom.window.close();}
});

test('incident table groups equipment effects, reports reference minutes once and exports detection contracts',()=>{
 const h=setup();try{
  const sim=simWithChain(),data=h.settings.conveyorObservationExport(sim,{id:'case'}),host=h.d.getElementById('minimal-diagnosis-observations');
  h.api.renderLineDiagnosis(host,data.diagnosisTable,data.rounds,sim);
  const table=host.querySelector('.diagnosis-incidents-table');assert(table);assert.equal(table.tBodies.length,2);
  assert.match(table.tBodies[0].rows[0].textContent,/I000001/);assert.match(table.tBodies[0].rows[0].textContent,/Pérdida exclusiva en referencia: 0.05 min/);
  assert.equal((table.tBodies[0].textContent.match(/Pérdida exclusiva/g)||[]).length,1);
  assert.match(table.tBodies[0].textContent,/F01 · Falla propia/);assert.match(table.tBodies[0].textContent,/F05 · Falta de alimentación/);assert.match(table.tBodies[0].textContent,/Efecto propagado/);
  assert.equal(host.querySelector('.diagnosis-catalog-table tbody').rows.length,20);assert.match(host.querySelector('.diagnosis-catalog-table').textContent,/No instrumentado/);
  assert.equal(data.eventCatalogVersion,OBSERVER_EVENT_CATALOG_VERSION);assert.equal(data.eventCatalog.length,20);assert.equal(data.diagnosisCoverage.incidentPolicy,'INCIDENT_ORIGIN_EXCLUSIVE_V1');assert(data.diagnosisCoverage.incidentDetailsComplete);
  assert.equal(data.controlDiagnosis.eventChainRounds[0].incidents,undefined);assert(data.rounds[0].eventChains.incidents.length);
  h.d.documentElement.lang='en';const english=h.settings.conveyorObservationExport(sim,{id:'case'});h.api.renderLineDiagnosis(host,english.diagnosisTable,english.rounds,sim);assert.match(host.querySelector('.diagnosis-catalog-table').textContent,/Not instrumented/);assert.match(host.querySelector('.diagnosis-incidents-table').textContent,/Exclusive reference loss/);
 }finally{h.dom.window.close();}
});

test('legacy histories do not acquire invented incident IDs and truncated logs retain an explicit warning',()=>{
 const h=setup();try{
  const sim=simWithChain(),host=h.d.getElementById('minimal-diagnosis-observations');
  sim.results.eventChains.incidentCoverage.complete=false;let data=h.settings.conveyorObservationExport(sim,{id:'case'});h.api.renderLineDiagnosis(host,data.diagnosisTable,data.rounds,sim);assert.match(host.textContent,/registro de incidentes alcanzó su límite/);assert.equal(data.diagnosisTable.causal.totalReferenceSeconds,4);
  delete sim.results.eventChains.incidentPolicy;delete sim.results.eventChains.incidents;delete sim.results.eventChains.lossGroups;
  data=h.settings.conveyorObservationExport(sim,{id:'case'});h.api.renderLineDiagnosis(host,data.diagnosisTable,data.rounds,sim);assert.equal(host.querySelector('.diagnosis-incidents-table'),null);assert.match(host.textContent,/no contienen incidentes numerados/);assert(host.querySelector('.diagnosis-causal-table'));assert.equal(data.diagnosisCoverage.incidentPolicy,null);
 }finally{h.dom.window.close();}
});
