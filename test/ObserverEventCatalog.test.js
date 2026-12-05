import test from 'node:test';
import assert from 'node:assert/strict';
import {OBSERVER_EVENT_CATALOG} from '../src/simulation/ObserverEventCatalog.js';
import {createEventChainObserver,observeEventChains,snapshotEventChains} from '../src/simulation/EventChainObserver.js';
import {prioritizeScenarioLosses} from '../src/analysis/ScenarioOptimization.js';
const zone={id:'belt',equipmentId:'belt',upstreamId:'A',downstreamId:'R',emptyGate:true,blockedGate:false};
const step=(o,t,a,r,z=zone,extra={})=>observeEventChains(o,{second:t,tickSeconds:1,machines:[{id:'A',state:a,...extra},{id:'R',state:r}],zones:[z]});
const pareto=s=>prioritizeScenarioLosses({referenceId:s.referenceId,equipment:[]},{rounds:1,eventChainRounds:[s]});
function reconciles(s){assert.equal(s.lossGroups.reduce((n,g)=>n+g.seconds,0),s.referenceLossSeconds);assert.equal(pareto(s).totalSeconds,s.referenceLossSeconds);}

test('mid-run snapshots flush stable intervals once and leave later accounting and saved copies correct',()=>{
 const o=createEventChainObserver('R');step(o,0,'FAILURE','STARVED');step(o,1,'FAILURE','STARVED');
 const saved=snapshotEventChains(o);assert.equal(saved.incidents[0].referenceLossSeconds,2);assert.equal(snapshotEventChains(o).lossGroups[0].seconds,2);
 step(o,2,'FAILURE','STARVED');step(o,3,'RUNNING','RUNNING');const final=snapshotEventChains(o);assert.equal(final.incidents[0].referenceLossSeconds,3);assert.equal(final.incidents[0].observations[0].seconds,3);assert.equal(saved.incidents[0].referenceLossSeconds,2);reconciles(final);
});

test('repeated failures have distinct IDs; origin and propagated exposure never add to reference loss',()=>{
 const o=createEventChainObserver('R');
 step(o,0,'FAILURE','STARVED');step(o,1,'RUNNING','STARVED');step(o,2,'RUNNING','RUNNING');step(o,3,'FAILURE','STARVED');
 const s=snapshotEventChains(o),failures=s.incidents.filter(i=>i.catalogId==='F01');
 assert.equal(failures.length,2);assert.notEqual(failures[0].id,failures[1].id);
 assert.equal(failures[0].originSeconds,1);assert.equal(failures[0].referenceLossSeconds,2);
 assert.deepEqual(failures[0].observations.map(v=>[v.equipmentId,v.catalogId,v.seconds]),[['A','F01',1],['R','F05',2]]);
 assert.equal(failures[1].referenceLossSeconds,1);assert.equal(s.lossGroups[0].seconds,3);assert.equal(s.lossGroups[0].episodes,2);reconciles(s);
});
test('an observed release timer starts a later control incident instead of charging the old failure forever',()=>{
 const o=createEventChainObserver('A'),blocked={...zone,emptyGate:false,blockedGate:true};
 step(o,0,'BACKUP_STOP','FAILURE',blocked);
 step(o,1,'BACKUP_STOP','RUNNING',{...blocked,releaseWaiting:true,patterns:16});
 step(o,2,'BACKUP_STOP','RUNNING',{...blocked,releaseWaiting:true,patterns:16});
 const s=snapshotEventChains(o),failure=s.incidents.find(i=>i.catalogId==='F01'),timer=s.incidents.find(i=>i.catalogId==='F11');
 assert.equal(failure.referenceLossSeconds,1);assert.equal(timer.referenceLossSeconds,2);assert.equal(timer.role,'CONTROL_HYPOTHESIS');
 assert.equal(timer.observations.find(v=>v.catalogId==='F11').seconds,2);assert(s.lossGroups.find(g=>g.key==='belt:F11'));reconciles(s);
});
test('overlapping episodes of the same origin group remain concurrent rather than selecting the first timestamp',()=>{
 const o=createEventChainObserver('R');step(o,0,'FAILURE','STARVED',zone,{stamp:1});step(o,1,'RUNNING','STARVED');step(o,2,'FAILURE','STARVED',zone,{stamp:2});
 const s=snapshotEventChains(o),concurrent=s.incidents.find(i=>i.role==='CONCURRENT');
 assert(concurrent);assert.equal(concurrent.parentIncidentIds.length,2);assert.equal(concurrent.referenceLossSeconds,1);
 assert.equal(s.lossGroups.find(g=>g.key==='A:FAILURE').seconds,2);assert.equal(s.lossGroups.find(g=>g.key==='COMPETING_ORIGINS').seconds,1);
 assert.equal(s.history.at(-1).relation,'COMPETING_ORIGINS');assert.equal(pareto(s).untransmittedOrigins.length,0);reconciles(s);
 assert.equal(s.buckets.find(g=>g.key==='COMPETING_ORIGINS').equipmentId,null);
});
test('buffered and unknown incidents stay explicit; uninstrumented physical causes are not invented',()=>{
 const o=createEventChainObserver('R');step(o,0,'FAILURE','RUNNING');step(o,1,'RUNNING','STARVED',{...zone,emptyGate:false});
 const s=snapshotEventChains(o);assert.equal(s.incidents.find(i=>i.catalogId==='F01').referenceLossSeconds,0);
 assert.equal(s.incidents.find(i=>i.role==='UNRESOLVED').referenceLossSeconds,1);
 assert(s.catalogObservations.every(v=>!['F03','F04','F15'].includes(v.catalogId)));
 for(const id of ['F03','F04','F15'])assert.equal(OBSERVER_EVENT_CATALOG.find(e=>e.id===id).support,'NOT_INSTRUMENTED');
 assert.equal(OBSERVER_EVENT_CATALOG.length,23);reconciles(s);
});
test('history, incident and observation limits never truncate Pareto or catalogue accounting',()=>{
 const o=createEventChainObserver('R',{historyLimit:1,incidentLimit:1,observationLimit:1});
 for(let t=0;t<20;t++)step(o,t,t%2?'RUNNING':'FAILURE',t%2?'RUNNING':'STARVED');
 const s=snapshotEventChains(o);assert.equal(s.incidents.length,1);assert.equal(s.incidentCoverage.omitted,9);assert.equal(s.incidentCoverage.complete,false);
 assert(s.incidents[0].observationDetailsTruncated);assert.equal(s.catalogObservations.find(v=>v.catalogId==='F05').seconds,10);assert.equal(s.referenceLossSeconds,10);reconciles(s);
});
test('instrumented patterns count consecutive new events and time local mechanisms without adding line minutes',()=>{
 const o=createEventChainObserver('R');
 step(o,0,'FAILURE','STARVED',{...zone,patterns:1|4|8|32|128,counts:{F10:1,F12:1,F17:1}});
 step(o,1,'FAILURE','STARVED',{...zone,patterns:1|4|8|32|128,counts:{F10:2,F12:2,F17:2}});
 const s=snapshotEventChains(o);
 for(const id of ['F10','F12','F17'])assert.equal(s.catalogObservations.find(v=>v.catalogId===id).count,2);
 for(const id of ['F07','F09'])assert.equal(s.catalogObservations.find(v=>v.catalogId===id).seconds,2);
 assert.equal(s.referenceLossSeconds,2);reconciles(s);
});
test('pulsing backup and prime permission are explicit control hypotheses with observed effects',()=>{
 const o=createEventChainObserver('A');step(o,0,'BACKUP_STOP','RUNNING',{...zone,emptyGate:false,blockedGate:true,pulseStop:true,commandStamp:0,patterns:2});
 const s=snapshotEventChains(o);assert.equal(s.incidents[0].catalogId,'F08');assert.equal(s.incidents[0].role,'CONTROL_HYPOTHESIS');assert.equal(s.referenceLossSeconds,1);reconciles(s);
 const p=createEventChainObserver('R');step(p,0,'RUNNING','WAITING_FOR_PRIME',{...zone,primeWaitingWithProduct:true,patterns:64});
 const ps=snapshotEventChains(p);assert.equal(ps.incidents[0].catalogId,'F13');assert.equal(ps.incidents[0].referenceLossSeconds,1);reconciles(ps);
});
test('recovery and actual discard remain attached to the incident but are outside downtime Pareto',()=>{
 const o=createEventChainObserver('R');
 step(o,0,'RUNNING','FAILURE');
 observeEventChains(o,{second:1,tickSeconds:1,machines:[{id:'A',state:'RUNNING'},{id:'R',state:'RAMPING_UP',scrapBottles:3}],zones:[{...zone,emptyGate:false,overflowUnits:2}]});
 step(o,2,'RUNNING','BACKUP_STOPPING',{...zone,emptyGate:false,blockedGate:true});
 step(o,3,'PLANNED_STOP','PLANNED_STOP');
 const s=snapshotEventChains(o),failure=s.incidents.find(i=>i.catalogId==='F01');
 assert.equal(failure.referenceLossSeconds,1);assert.equal(failure.observations.find(v=>v.catalogId==='F18').seconds,2);
 assert.equal(s.catalogObservations.find(v=>v.measure==='BOTTLES').units,3);assert.equal(s.catalogObservations.find(v=>v.measure==='NATIVE_UNITS').units,2);
 assert.equal(s.referenceLossSeconds,1);reconciles(s);
 const copy=snapshotEventChains(o);copy.lossGroups.find(g=>g.links.length)?.links.forEach(l=>l.from='mutated');assert(!snapshotEventChains(o).lossGroups.some(g=>g.links.some(l=>l.from==='mutated')));
});
