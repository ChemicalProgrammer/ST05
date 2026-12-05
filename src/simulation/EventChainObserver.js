import { OBSERVER_EVENT_CATALOG_VERSION, observerStateEvent, observerPatternEvents } from './ObserverEventCatalog.js';
import {createActivePeriodObserver,prepareActivePeriodStates,chargeActivePeriodTime,snapshotActivePeriods} from './ActivePeriodObserver.js';
// Passive, tick-aligned evidence. Connections and active material/control gates
// support a propagation hypothesis, not proof of a unique physical root cause.
const chainIntrinsicStates = new Set(['FAILURE','MICRO_STOP','PLANNED_STOP','EMERGENCY_STOP','PAUSED','STOPPED']);
const chainBlockedStates = new Set(['BLOCKED','BACKUP_STOP','BACKUP_STOPPING']);
const chainStarvedStates = new Set(['STARVED','WAITING_FOR_PRIME']);
function chainConstrained(state){return chainIntrinsicStates.has(state)||chainBlockedStates.has(state)||chainStarvedStates.has(state);}
export function createEventChainObserver(referenceId,{historyLimit=128,incidentLimit=128,observationLimit=16}={}){
  return {referenceId,historyLimit,incidentLimit,observationLimit,dynamicBottlenecks:createActivePeriodObserver(),incidentSerial:0,incidents:[],incidentsDropped:0,lossGroups:new Map(),catalogTotals:new Map(),activeContexts:new Map(),lastScrap:new Map(),lastOverflow:new Map(),observedSeconds:0,referenceLossSeconds:0,previous:new Map(),roots:new Map(),buckets:new Map(),history:[],historyDropped:0,lastSignature:null};
}
export function observeEventChains(observer,{second,tickSeconds,machines,zones}){
  const sameMachineStates=machines.length===observer.previous.size&&machines.every(m=>{const previous=observer.previous.get(m.id);return previous?.state===m.state&&previous.stamp===m.stamp;});
  const unchanged=observer.gateStates?.length===zones.length&&sameMachineStates&&zones.every((z,i)=>chainGatesUnchanged(observer.gateStates[i],z));
  const previousSignals=observer.timeline?.signals;
  if(!sameMachineStates||previousSignals?.length!==zones.length||zones.some((z,i)=>episodeSignalBits(z)!==previousSignals[i])){
    updateEpisodeTimeline(observer,second,machines,zones);
    observer.timeline.signals=zones.map(episodeSignalBits);
  }
  observer.timeline.through=second+tickSeconds;
  if(unchanged){chargeEventChainInterval(observer,second,tickSeconds);chargeCatalogQuantities(observer,machines,zones,second);return;}
  if(!sameMachineStates)prepareActivePeriodStates(observer.dynamicBottlenecks,machines,second);
  flushChainIncidentTime(observer);
  observer.gateStates=zones.map(z=>({bits:chainGateBits(z),commandStamp:z.commandStamp,F10:z.counts?.F10||0,F12:z.counts?.F12||0,F17:z.counts?.F17||0}));
  const nodes=new Map(machines.map(m=>[m.id,{id:m.id,state:m.state,stamp:m.stamp,causes:new Map(),tokens:new Map(),members:new Set([m.id]),links:new Map(),continued:false}]));
  for(const node of nodes.values()){
    const prev=observer.previous.get(node.id);
    if(chainIntrinsicStates.has(node.state)){
      const key=node.id+':'+node.state;
      let root=observer.roots.get(key);
      if(!root){root={key,equipmentId:node.id,state:node.state,originSeconds:0,episodes:0,referenceSeconds:0};observer.roots.set(key,root);}

      const same=prev?.state===node.state&&prev.stamp===node.stamp;
      if(!same)root.episodes++;
      node.causes.set(key,root);
      const token=same?prev.ownToken:createChainIncident(observer,{key,equipmentId:node.id,state:node.state,catalogId:observerStateEvent(node.state)||'U_STOP',role:node.state==='PLANNED_STOP'?'SCHEDULED':'TRIGGER'},second);
      node.ownToken=token;node.tokens.set(token.id,token);

    }
  }
  for(const z of zones){
    const up=nodes.get(z.upstreamId),down=nodes.get(z.downstreamId);
    const candidate=z.releaseWaiting?{node:up,id:'F11'}:z.pulseStop?{node:up,id:'F08'}:z.primeWaitingWithProduct?{node:down,id:'F13'}:null;
    if(!candidate||!candidate.node||candidate.node.ownToken||!chainConstrained(candidate.node.state))continue;
    const node=candidate.node,prev=observer.previous.get(node.id),key=(z.equipmentId||z.id)+':'+candidate.id;
    const same=prev?.controlKey===key&&(candidate.id!=='F08'||prev.controlStamp===z.commandStamp);
    let root=observer.roots.get(key);if(!root){root={key,equipmentId:z.equipmentId||z.id,state:candidate.id,originSeconds:0,episodes:0,referenceSeconds:0};observer.roots.set(key,root);}
    if(!same)root.episodes++;
    node.ownToken=same?prev.ownToken:createChainIncident(observer,{key,equipmentId:root.equipmentId,state:candidate.id,catalogId:candidate.id,role:'CONTROL_HYPOTHESIS'},second);
    node.controlKey=key;node.controlStamp=z.commandStamp;node.causes.set(key,root);node.tokens.set(node.ownToken.id,node.ownToken);
  }
  const edges=[];
  for(const z of zones){
    const up=nodes.get(z.upstreamId),down=nodes.get(z.downstreamId);if(!up||!down||up===down)continue;
    if(!up.controlKey&&chainBlockedStates.has(up.state)&&z.blockedGate)edges.push({from:down,to:up,zone:z.equipmentId||z.id});
    if(!down.controlKey&&chainStarvedStates.has(down.state)&&z.emptyGate)edges.push({from:up,to:down,zone:z.equipmentId||z.id});
  }
  // Preserve provenance only across an uninterrupted symptom and its SAME gate.
  // An origin may already have recovered while the material/control effect lasts.
  for(const edge of edges){
    const prev=observer.previous.get(edge.to.id);
    if(prev?.state===edge.to.state&&prev.gates?.includes(edge.zone)){
      for(const [key,root] of prev.causes)edge.to.causes.set(key,root);
      for(const [key,token] of prev.tokens)edge.to.tokens.set(key,token);
      for(const member of prev.members)edge.to.members.add(member);
      for(const [key,link] of prev.links)edge.to.links.set(key,link);
      edge.to.continued=prev.causes.size>0;
    }
    edge.to.links.set(edge.from.id+'>'+edge.to.id+':'+edge.zone,{from:edge.from.id,to:edge.to.id,via:edge.zone});
    edge.to.members.add(edge.zone);edge.to.gates=(edge.to.gates||[]).concat(edge.zone);
  }
  // Fixed point covers both directions, including simultaneous competing causes.
  for(let pass=0;pass<nodes.size;pass++){
    let changed=false;
    for(const {from,to} of edges){
      if(!chainConstrained(from.state))continue;
      for(const [key,root] of from.causes)if(!to.causes.has(key)){to.causes.set(key,root);changed=true;}
      for(const [key,token] of from.tokens)if(!to.tokens.has(key)){to.tokens.set(key,token);changed=true;}
      for(const member of from.members)if(!to.members.has(member)){to.members.add(member);changed=true;}
      for(const [key,link] of from.links)if(!to.links.has(key)){to.links.set(key,link);changed=true;}
      to.continued ||= from.continued;
    }
    if(!changed)break;
  }
  const reference=nodes.get(observer.referenceId);
  if(reference)reference.continued=[...reference.tokens.values()].some(token=>![...nodes.values()].some(n=>n.ownToken===token));
  prepareChainIncidents(observer,nodes,edges,zones,second);
  observer.previous=nodes;
  observer.activeRoots=[...new Map([...nodes.values()].filter(n=>n.ownToken).map(n=>[n.ownToken.key,n.causes.get(n.ownToken.key)])).values()];
  observer.activeOriginIncidents=[...new Map([...nodes.values()].filter(n=>n.ownToken).map(n=>[n.ownToken.id,n.ownToken])).values()];
  prepareEventChainInterval(observer,second);
  chargeEventChainInterval(observer,second,tickSeconds);
  chargeCatalogQuantities(observer,machines,zones,second);
}
function prepareEventChainInterval(observer,second){
  observer.activeBucket=null;observer.activeHistory=null;observer.activeReferenceRoot=null;observer.activeLossIncident=null;
  const reference=observer.previous.get(observer.referenceId);
  if(reference&&(reference.state==='FAILURE'||reference.state==='MICRO_STOP'||reference.state!=='BACKUP_STOPPING'&&chainBlockedStates.has(reference.state)||chainStarvedStates.has(reference.state))){
    const keys=[...reference.causes.keys()].sort();
    const count=reference.tokens.size;
    const relation=count===1?(reference.continued?'CONTINUED_GATE':'CONNECTED_GATE'):count>1?'COMPETING_ORIGINS':'UNRESOLVED';
    const key=count===1?keys[0]:relation;
    let bucket=observer.buckets.get(key);
    if(!bucket){bucket={key,relation,equipmentId:count===1?reference.causes.get(keys[0]).equipmentId:null,state:count===1?reference.causes.get(keys[0]).state:null,seconds:0,continuedSeconds:0,members:new Set(),links:new Map(),origins:new Set(),firstSecond:second,lastSecond:second};observer.buckets.set(key,bucket);}
    observer.activeBucket=bucket;observer.activeContinued=reference.continued;observer.activeLossIncident=reference.incident;
    for(const member of reference.members)bucket.members.add(member);
    for(const [key,link] of reference.links)bucket.links.set(key,link);
    for(const root of keys)bucket.origins.add(root);
    if(count===1)observer.activeReferenceRoot=reference.causes.get(keys[0]);
    const signature=(reference.incident?.id||'')+':'+key+':'+reference.state+':'+relation+':'+[...reference.members].sort().join(',');
    if(signature===observer.lastSignature&&observer.lastRecorded&&observer.history.length)observer.activeHistory=observer.history[observer.history.length-1];
    else if(observer.history.length<observer.historyLimit){observer.lastRecorded=true;observer.history.push({startSecond:second,endSecond:second,referenceState:reference.state,incidentId:reference.incident?.id,originIncidentIds:[...reference.tokens.keys()],key,relation,members:[...reference.members],links:[...reference.links.values()],origins:keys});}
    else {observer.lastRecorded=false;observer.historyDropped++;}
    if(observer.lastRecorded)observer.activeHistory=observer.history[observer.history.length-1];
    observer.lastSignature=signature;
  }else observer.lastSignature=null;
}

function chargeEventChainInterval(observer,second,tickSeconds){
  chargeActivePeriodTime(observer.dynamicBottlenecks,second,tickSeconds);
  for(const root of observer.activeRoots)root.originSeconds+=tickSeconds;
  observer.observedSeconds+=tickSeconds;
  // Stable states share one interval. Charge its catalogue detail on the next
  // transition or snapshot, avoiding per-observation work on every engine tick.
  observer.pendingIncidentSeconds=(observer.pendingIncidentSeconds||0)+tickSeconds;observer.pendingIncidentEnd=second+tickSeconds;
  if(observer.activeBucket){
    observer.referenceLossSeconds+=tickSeconds;
    observer.activeBucket.seconds+=tickSeconds;observer.activeBucket.lastSecond=second+tickSeconds;
    if(observer.activeContinued)observer.activeBucket.continuedSeconds+=tickSeconds;
    if(observer.activeReferenceRoot)observer.activeReferenceRoot.referenceSeconds+=tickSeconds;
    if(observer.activeHistory)observer.activeHistory.endSecond=second+tickSeconds;
  }
}
export function snapshotEventChains(observer){
  if(!observer)return undefined;
  flushChainIncidentTime(observer);
  return {episodeTimeline:snapshotEpisodeTimeline(observer.timeline),schema:'LINE_EVENT_CHAINS_V1',referenceId:observer.referenceId,observedSeconds:observer.observedSeconds,referenceLossSeconds:observer.referenceLossSeconds,
    catalogVersion:OBSERVER_EVENT_CATALOG_VERSION,incidentPolicy:'INCIDENT_ORIGIN_EXCLUSIVE_V1',eventExposurePolicy:'GROUPED_LOCAL_EXPOSURE_V1',dynamicBottlenecks:snapshotActivePeriods(observer.dynamicBottlenecks),
    incidentCoverage:{limit:observer.incidentLimit,recorded:observer.incidents.length,omitted:observer.incidentsDropped,complete:observer.incidentsDropped===0&&observer.incidents.every(i=>!i.observationDetailsTruncated),observationLimit:observer.observationLimit},
    incidents:observer.incidents.map(i=>({...i,parentIncidentIds:i.parentIncidentIds.slice(),observations:[...i.observations.values()].map(o=>({...o}))})),
    lossGroups:[...observer.lossGroups.values()].map(g=>{const {eventTimes,...rest}=g;return {...rest,events:[...eventTimes.values()].map(e=>({...e})),members:[...g.members],links:[...g.links.values()].map(l=>({...l})),origins:[...g.origins]};}),
    catalogObservations:[...observer.catalogTotals.values()].map(o=>({...o})),
    roots:[...observer.roots.values()].map(r=>({...r})),buckets:[...observer.buckets.values()].map(b=>({...b,members:[...b.members],links:[...b.links.values()].map(l=>({...l})),origins:[...b.origins]})),
    history:observer.history.map(h=>({...h,originIncidentIds:h.originIncidentIds?.slice(),members:h.members.slice(),links:h.links.map(l=>({...l})),origins:h.origins.slice()})),historyLimit:observer.historyLimit,historyTruncated:observer.historyDropped>0,
    interpretation:'Exclusive constrained-state time of the reference; excludes running speed loss, ramps and planned/reference administrative stops. A connected gate supports a hypothesis. Continued effects retain provenance only while the same gate and symptom persist. Competing and unresolved time is counted once, never assigned in full to several origins. Zero reference impact does not by itself prove buffer absorption.'};
}

function chainGateBits(z){return (z.blockedGate?1:0)|(z.emptyGate?2:0)|((z.patterns||0)<<2)|(z.releaseWaiting?1024:0)|(z.pulseStop?2048:0)|(z.primeWaitingWithProduct?4096:0);}
function chainGatesUnchanged(previous,z){return previous.bits===chainGateBits(z)&&previous.commandStamp===z.commandStamp&&previous.F10===(z.counts?.F10||0)&&previous.F12===(z.counts?.F12||0)&&previous.F17===(z.counts?.F17||0);}
function createChainIncident(observer,origin,second,parents=[]){
  const incident={id:'I'+String(++observer.incidentSerial).padStart(6,'0'),...origin,parentIncidentIds:parents,startSecond:second,endSecond:second,originEndSecond:second,originSeconds:0,referenceLossSeconds:0,observations:new Map(),observationDetailsTruncated:false};
  if(observer.incidents.length<observer.incidentLimit)observer.incidents.push(incident);else observer.incidentsDropped++;
  if(!observer.lossGroups.has(origin.key))observer.lossGroups.set(origin.key,{...origin,seconds:0,originSeconds:0,episodes:0,continuedSeconds:0,eventTimes:new Map(),members:new Set(),links:new Map(),origins:new Set(),firstSecond:second,lastSecond:second});
  observer.lossGroups.get(origin.key).episodes++;
  return incident;
}
function chainIncidentObservation(observer,incident,equipmentId,catalogId,role,measure='SECONDS',second=0){
  const key=equipmentId+':'+catalogId+':'+role+':'+measure,globalKey=key;
  let total=observer.catalogTotals.get(globalKey);
  if(!total){total={equipmentId,catalogId,role,measure,seconds:0,count:0,units:0};observer.catalogTotals.set(globalKey,total);}
  let row=incident.observations.get(key);
  if(!row&&incident.observations.size<observer.observationLimit){row={equipmentId,catalogId,role,measure,seconds:0,count:0,units:0,firstSecond:second,lastSecond:second};incident.observations.set(key,row);}
  else if(!row)incident.observationDetailsTruncated=true;
  return {key:incident.id+':'+key,total,row,incident};
}
function prepareChainIncidents(observer,nodes,edges,zones,second){
  const contexts=new Map(),active=[],keys=new Set();
  function context(key,origin,parents=[]){
    let incident=contexts.get(key)||observer.activeContexts.get(key);
    if(!incident)incident=createChainIncident(observer,origin,second,parents);
    contexts.set(key,incident);return incident;
  }
  // A recovery observation may retain its immediately preceding incident. It
  // never becomes a new stop cause merely because the machine is ramping.
  for(const node of nodes.values())if(['STARTING','RAMPING_UP','BACKUP_STOPPING'].includes(node.state)&&!node.tokens.size){
    const prev=observer.previous.get(node.id);
    if(prev?.tokens.size)for(const [id,token] of prev.tokens)node.recoveryTokens=(node.recoveryTokens||new Map()).set(id,token);
    else if(prev?.recoveryTokens)node.recoveryTokens=prev.recoveryTokens;
  }
  // Unknown connected effects share an incident, without inventing an origin.
  const unseen=new Set([...nodes.values()].filter(n=>chainConstrained(n.state)&&!n.tokens.size&&!n.recoveryTokens?.size).map(n=>n.id));
  while(unseen.size){
    const stack=[unseen.values().next().value],members=[];unseen.delete(stack[0]);
    while(stack.length){const id=stack.pop();members.push(nodes.get(id));for(const edge of edges){const other=edge.from.id===id?edge.to.id:edge.to.id===id?edge.from.id:null;if(other&&unseen.delete(other))stack.push(other);}}
    const previous=[...new Set(members.map(n=>{const prev=observer.previous.get(n.id);return prev?.state===n.state?prev.incident:null;}).filter(i=>i?.role==='UNRESOLVED'))];
    const key='UNKNOWN:'+members.map(n=>n.id).sort().join(',');
    const incident=previous.length===1?previous[0]:context(key,{key:'UNRESOLVED',catalogId:'U03',role:'UNRESOLVED',equipmentId:null,state:null},previous.map(i=>i.id));
    contexts.set(key,incident);for(const node of members)node.incident=incident;
  }
  for(const node of nodes.values()){
    const tokens=node.tokens.size?node.tokens:node.recoveryTokens;
    if(tokens?.size===1)node.incident=tokens.values().next().value;
    else if(tokens?.size>1){const parents=[...tokens.keys()].sort();node.incident=context('CONCURRENT:'+parents.join(','),{key:'COMPETING_ORIGINS',catalogId:'U02',role:'CONCURRENT',equipmentId:null,state:null},parents);}
    const catalogId=observerStateEvent(node.state)||(node.ownToken?'U_STOP':null);
    if(catalogId&&!node.incident)node.incident=context('LOCAL:'+node.id+':'+catalogId,{key:node.id+':'+catalogId,catalogId,role:'RECOVERY',equipmentId:node.id,state:node.state});
    if(!node.incident||!catalogId)continue;
    const role=node.controlKey?'PROPAGATED':node.ownToken?(catalogId==='F19'?'SCHEDULED':'TRIGGER'):catalogId==='F18'?'RECOVERY':node.incident.role==='UNRESOLVED'?'UNRESOLVED':'PROPAGATED';
    active.push(chainIncidentObservation(observer,node.incident,node.id,catalogId,role,'SECONDS',second));
    if(node.controlKey)active.push(chainIncidentObservation(observer,node.incident,node.ownToken.equipmentId,node.ownToken.catalogId,'CONTROL_HYPOTHESIS','SECONDS',second));
  }
  for(const z of zones){
    const up=nodes.get(z.upstreamId),down=nodes.get(z.downstreamId);
    for(const catalogId of observerPatternEvents(z.patterns||0)){
      const relevant=['F12','F13'].includes(catalogId)?down:up;
      let incident=relevant?.incident;
      if(!incident)incident=context('PATTERN:'+(z.equipmentId||z.id)+':'+catalogId,{key:(z.equipmentId||z.id)+':'+catalogId,catalogId,role:'MECHANISM',equipmentId:z.equipmentId||z.id,state:catalogId});
      // Control origins are already timed at their controlling node.
      if(relevant?.controlKey&&relevant.ownToken.catalogId===catalogId)continue;
      const measure=['F10','F12','F17'].includes(catalogId)?'COUNT':'SECONDS';
      const item=chainIncidentObservation(observer,incident,z.equipmentId||z.id,catalogId,'MECHANISM',measure,second);
      item.count=measure==='COUNT'?Math.max(0,(z.counts?.[catalogId]||0)-(observer.patternCounters?.get(z.id)?.[catalogId]||0)):1;
      active.push(item);
    }
  }
  const oldKeys=observer.observationKeys||new Set();
  for(const item of active){if(keys.has(item.key))continue;keys.add(item.key);if(item.total.measure==='COUNT'||!oldKeys.has(item.key)){const count=item.count??1;item.total.count+=count;if(item.row)item.row.count+=count;}}
  observer.activeObservations=active.filter((item,i)=>active.findIndex(other=>other.key===item.key)===i);
  observer.observationKeys=keys;observer.activeContexts=contexts;
  observer.patternCounters=new Map(zones.map(z=>[z.id,{...z.counts}]));
}
function chargeChainIncidents(observer,second,tickSeconds){
  for(const incident of observer.activeOriginIncidents||[]){incident.originSeconds+=tickSeconds;incident.originEndSecond=second+tickSeconds;observer.lossGroups.get(incident.key).originSeconds+=tickSeconds;}
  for(const item of observer.activeObservations||[]){
    item.incident.endSecond=second+tickSeconds;
    if(item.total.measure==='SECONDS'){
      item.total.seconds+=tickSeconds;if(item.row)item.row.seconds+=tickSeconds;
      const events=observer.lossGroups.get(item.incident.key).eventTimes,key=JSON.stringify([item.total.equipmentId,item.total.catalogId]);
      let event=events.get(key);if(!event){event={equipmentId:item.total.equipmentId,catalogId:item.total.catalogId,seconds:0};events.set(key,event);}event.seconds+=tickSeconds;
    }
    if(item.row)item.row.lastSecond=second+tickSeconds;
  }
  const incident=observer.activeLossIncident;if(!incident)return;
  incident.referenceLossSeconds+=tickSeconds;incident.endSecond=second+tickSeconds;
  const group=observer.lossGroups.get(incident.key),ref=observer.previous.get(observer.referenceId);
  group.seconds+=tickSeconds;group.lastSecond=second+tickSeconds;
  if(ref.continued)group.continuedSeconds+=tickSeconds;
  for(const id of ref.members)group.members.add(id);
  for(const [key,link] of ref.links)group.links.set(key,link);
  for(const key of ref.causes.keys())group.origins.add(key);
}
function flushChainIncidentTime(observer){
  const seconds=observer.pendingIncidentSeconds||0;if(!seconds)return;
  chargeChainIncidents(observer,observer.pendingIncidentEnd-seconds,seconds);observer.pendingIncidentSeconds=0;
}
function chargeCatalogQuantities(observer,machines,zones,second){
  chargeCatalogQuantity(observer,machines,observer.lastScrap,'scrapBottles','BOTTLES',second);
  chargeCatalogQuantity(observer,zones,observer.lastOverflow,'overflowUnits','NATIVE_UNITS',second);
}
function chargeCatalogQuantity(observer,items,previous,field,measure,second){
  for(const item of items){
    const value=item[field];if(!(value>0)||!Number.isFinite(value))continue;
    const delta=value-(previous.get(item.id)||0);if(!(delta>0))continue;previous.set(item.id,value);
    const node=observer.previous.get(item.id)||observer.previous.get(item.upstreamId);
    let incident=node?.incident;
    if(!incident)incident=observer.activeContexts.get('QUALITY:'+item.id);
    if(!incident){incident=createChainIncident(observer,{key:(item.equipmentId||item.id)+':F20',catalogId:'F20',role:'QUALITY',equipmentId:item.equipmentId||item.id,state:'F20'},second);observer.activeContexts.set('QUALITY:'+item.id,incident);}
    const event=chainIncidentObservation(observer,incident,item.equipmentId||item.id,'F20','QUALITY',measure,second);
    event.total.units+=delta;if(event.row){event.row.units+=delta;event.row.lastSecond=second;}
    incident.endSecond=Math.max(incident.endSecond,second);
  }
}

// Each rising edge gets one immutable parent. An upstream symptom can outlive
// its parent. A later signal never adopts an already open symptom retroactively.
function episodeSignalBits(z){
  return (z.sensorOccupied?1:0)|(z.backupCommand?2:0)|(z.entryFull?4:0)|(z.emptyGate?8:0);
}
function updateEpisodeTimeline(observer,second,machines,zones){
  const t=observer.timeline??={active:new Map(),open:new Map(),closed:[],serial:0,dropped:0,start:second};
  const signals=new Map(),states=new Map(machines.map(m=>[m.id,m.state]));
  const key=(kind,id)=>JSON.stringify([kind,id]);
  const machineKey=id=>key('machine',id);
  function signal(id,equipmentId,catalogId,state,stamp){
    const row={id,equipmentId,catalogId,state,stamp,parents:[]};
    signals.set(id,row);return row;
  }
  for(const m of machines){
    if(chainConstrained(m.state))signal(machineKey(m.id),m.id,observerStateEvent(m.state)||'U_STOP',m.state,m.stamp);
  }
  for(const z of zones){
    const equipment=z.equipmentId||z.id,up=machineKey(z.upstreamId),down=machineKey(z.downstreamId);
    const sensor=key('sensor',z.id),command=key('command',z.id),entry=key('entry',z.id);
    const downstreamConstraint=chainIntrinsicStates.has(states.get(z.downstreamId))||chainBlockedStates.has(states.get(z.downstreamId));
    for(const [active,id,code] of [[z.sensorOccupied,sensor,'F21'],[z.entryFull,entry,'F23']]){
      if(active){
        const row=signal(id,equipment,code,code);
        if(downstreamConstraint)row.parents.push(down);
      }
    }
    if(z.backupCommand)signal(command,equipment,'F22','F22').parents.push(sensor);
    const upstream=signals.get(up),downstream=signals.get(down);
    if(upstream&&chainBlockedStates.has(upstream.state)){
      if(upstream.state==='BLOCKED'&&z.entryFull)upstream.parents.push(entry);
      else if(z.backupCommand)upstream.parents.push(command);
    }
    if(downstream&&chainStarvedStates.has(downstream.state)&&z.emptyGate&&upstream&&
      (chainIntrinsicStates.has(upstream.state)||chainStarvedStates.has(upstream.state)))downstream.parents.push(up);
  }
  for(const [id,live] of t.active){
    const next=signals.get(id);
    if(next?.state===live.event.state&&next.stamp===live.stamp)continue;
    live.event.endSecond=second;live.group.active--;t.active.delete(id);
  }
  function begin(row){
    if(t.active.has(row.id))return t.active.get(row.id);
    if(row.visiting)return null;
    row.visiting=true;
    const candidates=[...new Set(row.parents)].map(id=>signals.get(id)).filter(Boolean);
    const parent=candidates.length===1?begin(candidates[0]):null;
    const id=++t.serial;
    const group=parent?.group||{id,events:[],startSecond:second,endSecond:null,active:0,omitted:0};
    const event={id,parentId:parent?.event.id??null,equipmentId:row.equipmentId,catalogId:row.catalogId,state:row.state,startSecond:second,endSecond:null};
    const live={event,group,stamp:row.stamp};
    if(group.events.length<256)group.events.push(event);else group.omitted++;
    group.active++;t.open.set(group.id,group);t.active.set(row.id,live);
    row.visiting=false;return live;
  }
  for(const row of signals.values())begin(row);
  for(const [id,g] of t.open)if(!g.active){
    g.endSecond=second;t.open.delete(id);t.closed.push(g);
    if(t.closed.length>observer.incidentLimit){
      // Prefer retaining propagated episodes over isolated package pulses.
      const isolated=t.closed.findIndex(x=>x.events.length===1);
      t.closed.splice(isolated<0?0:isolated,1);t.dropped++;
    }
  }
}
function snapshotEpisodeTimeline(t){
  if(!t)return undefined;
  return {startSecond:t.start,throughSecond:t.through,omittedGroups:t.dropped,
    groups:[...t.closed,...t.open.values()].map(g=>({id:g.id,startSecond:g.startSecond,endSecond:g.endSecond,
      durationSeconds:(g.endSecond??t.through)-g.startSecond,omittedEvents:g.omitted,
      events:g.events.map(e=>({...e,durationSeconds:(e.endSecond??t.through)-e.startSecond}))}))};
}
