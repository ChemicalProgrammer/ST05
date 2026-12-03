import test from 'node:test';import assert from 'node:assert/strict';
import {summarizeObservationTables} from '../src/analysis/ObservationTables.js';
import {createEventChainObserver,observeEventChains,snapshotEventChains} from '../src/simulation/EventChainObserver.js';
import {observationTablesFixture} from './helpers/ObservationTablesFixture.js';
import {simulatedEvidence} from './helpers/ScenarioEvidenceFixture.js';

test('separate events retain the requested A/B/C/D minutes; relationships show 309/174 and causes A/C',()=>{
 const source=observationTablesFixture(),before=JSON.stringify(source),data=summarizeObservationTables([{eventChains:source}]);
 assert(data.eventsComplete&&data.relationsComplete);assert.deepEqual(data.events.map(e=>[e.id,e.seconds/60]),[['A',204],['B',105],['C',90],['D',84]]);
 assert.deepEqual(data.relations.map(r=>[r.eventIds,r.seconds/60,r.causeEventIds,r.referenceSeconds/60]),[[['A','B'],309,['A'],105],[['C','D'],174,['C'],84]]);
 assert.equal(JSON.stringify(source),before);assert.notEqual(data.relations.reduce((n,r)=>n+r.seconds,0),source.referenceLossSeconds);
});
test('both tables average all observed rounds, including zero-event rounds',()=>{
 const source=observationTablesFixture(),zero={...source,catalogObservations:[],lossGroups:[],roots:[],incidents:[],referenceLossSeconds:0};
 const data=summarizeObservationTables([{eventChains:source},{eventChains:zero}],{expectedRounds:2});
 assert(data.eventsComplete&&data.relationsComplete);assert.equal(data.events[0].seconds/60,102);assert.equal(data.relations[0].seconds/60,154.5);assert.equal(data.relations[0].referenceSeconds/60,52.5);
 const partial=summarizeObservationTables([{eventChains:source},{}],{expectedRounds:2});assert(!partial.eventsComplete&&!partial.relationsComplete);assert.equal(partial.observedRounds,1);
});
test('a shorter trigger remains the cause even when a longer propagated event gets the first ID',()=>{
 const source=observationTablesFixture();source.catalogObservations[0].seconds=105*60;source.catalogObservations[1].seconds=204*60;source.lossGroups[0].events[0].seconds=105*60;source.lossGroups[0].events[1].seconds=204*60;
 const data=summarizeObservationTables([{eventChains:source}]);assert.equal(data.events[0].catalogId,'F06');assert.deepEqual(data.relations[0].causeEventIds,['B']);assert.equal(data.relations[0].seconds/60,309);
});
test('real physical round output reconciles both time tables across all seeds',async()=>{
 const sim=await simulatedEvidence(),rows=sim.results.batch.rows,data=summarizeObservationTables(rows,{expectedRounds:3});
 assert(data.eventsComplete&&data.relationsComplete);assert(Math.abs(data.events.reduce((sum,e)=>sum+e.seconds,0)-data.relations.reduce((sum,r)=>sum+r.seconds,0))<1e-9);
 assert(Math.abs(data.relations.reduce((sum,r)=>sum+r.referenceSeconds,0)-rows.reduce((sum,r)=>sum+r.eventChains.referenceLossSeconds,0)/3)<1e-9);
});
test('complete group exposure survives incident and local-detail limits; exported maps and prior snapshots stay isolated',()=>{
 const o=createEventChainObserver('R',{incidentLimit:1,observationLimit:1});
 for(let t=0;t<20;t++)observeEventChains(o,{second:t,tickSeconds:1,machines:[{id:'A',state:t%2?'RUNNING':'FAILURE'},{id:'R',state:t%2?'RUNNING':'STARVED'}],zones:[{id:'belt',equipmentId:'belt',upstreamId:'A',downstreamId:'R',emptyGate:true}]});
 const source=snapshotEventChains(o),data=summarizeObservationTables([{eventChains:source}]);assert(!source.incidentCoverage.complete);assert(data.relationsComplete);
 assert.equal(data.events.reduce((n,e)=>n+e.seconds,0),20);assert.equal(data.relations[0].seconds,20);assert.equal(data.relations[0].referenceSeconds,10);
 source.lossGroups[0].events[0].seconds=999;assert.equal(snapshotEventChains(o).lossGroups[0].events[0].seconds,10);
});
test('old snapshots use only saved relationships and explicitly mark truncated or missing detail',()=>{
 const source=observationTablesFixture();delete source.eventExposurePolicy;source.lossGroups.forEach(g=>delete g.events);
 let data=summarizeObservationTables([{eventChains:source}]);assert(data.relationsComplete);assert.equal(data.relations[0].seconds/60,309);
 source.incidentCoverage.complete=false;source.incidents.pop();data=summarizeObservationTables([{eventChains:source}]);assert(data.eventsComplete);assert(!data.relationsComplete);assert.equal(data.relations.length,1);
 delete source.incidents;data=summarizeObservationTables([{eventChains:source}]);assert.equal(data.events.length,4);assert.equal(data.relations.length,0);assert(!data.relationsComplete);
});
test('concurrent and unresolved groups cannot select an arbitrary cause; counts are not converted to time',()=>{
 const source=observationTablesFixture();source.lossGroups[0].role='CONCURRENT';source.lossGroups[0].equipmentId=null;source.lossGroups[0].origins=['A:FAILURE','C:FAILURE'];
 source.lossGroups[1].role='UNRESOLVED';source.lossGroups[1].equipmentId=null;
 source.catalogObservations.push({equipmentId:'belt',catalogId:'F20',measure:'BOTTLES',units:200,seconds:0},{equipmentId:'belt',catalogId:'F10',measure:'COUNT',count:20,seconds:0});
 const data=summarizeObservationTables([{eventChains:source}]);assert.equal(data.events.length,4);assert.equal(data.relations[0].causeStatus,'CONCURRENT');assert.deepEqual(data.relations[0].causeEventIds,['A','C']);assert.equal(data.relations[1].causeStatus,'UNRESOLVED');assert.deepEqual(data.relations[1].causeEventIds,[]);
});
test('event IDs remain unique beyond Z and data damage cannot claim full relationship coverage',()=>{
 const source=observationTablesFixture();for(let n=0;n<27;n++){const event={equipmentId:'extra'+n,catalogId:'F18',measure:'SECONDS',seconds:1};source.catalogObservations.push(event);source.lossGroups[0].events.push(event);}
 let data=summarizeObservationTables([{eventChains:source}]);assert(data.relationsComplete);assert.equal(new Set(data.events.map(e=>e.id)).size,31);assert(data.events.some(e=>e.id==='AA'));
 source.lossGroups[0].events.pop();data=summarizeObservationTables([{eventChains:source}]);assert(!data.relationsComplete);
});
