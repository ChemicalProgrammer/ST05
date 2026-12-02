// Passive, tick-aligned evidence. Connections and active material/control gates
// support a propagation hypothesis, not proof of a unique physical root cause.
const chainIntrinsicStates = new Set(['FAILURE','MICRO_STOP','PLANNED_STOP','EMERGENCY_STOP','PAUSED','STOPPED']);
const chainBlockedStates = new Set(['BLOCKED','BACKUP_STOP','BACKUP_STOPPING']);
const chainStarvedStates = new Set(['STARVED','WAITING_FOR_PRIME']);
function chainConstrained(state){return chainIntrinsicStates.has(state)||chainBlockedStates.has(state)||chainStarvedStates.has(state);}
export function createEventChainObserver(referenceId,{historyLimit=128}={}){
  return {referenceId,historyLimit,observedSeconds:0,referenceLossSeconds:0,previous:new Map(),roots:new Map(),buckets:new Map(),history:[],historyDropped:0,lastSignature:null};
}
export function observeEventChains(observer,{second,tickSeconds,machines,zones}){
  const unchanged=observer.gateStates?.length===zones.length&&machines.length===observer.previous.size&&machines.every(m=>observer.previous.get(m.id)?.state===m.state)&&zones.every((z,i)=>observer.gateStates[i]===(Number(z.blockedGate)*2+Number(z.emptyGate)));
  if(unchanged){chargeEventChainInterval(observer,second,tickSeconds);return;}
  observer.gateStates=zones.map(z=>Number(z.blockedGate)*2+Number(z.emptyGate));
  const nodes=new Map(machines.map(m=>[m.id,{id:m.id,state:m.state,causes:new Map(),members:new Set([m.id]),links:new Map(),continued:false}]));
  for(const node of nodes.values()){
    const prev=observer.previous.get(node.id);
    if(chainIntrinsicStates.has(node.state)){
      const key=node.id+':'+node.state;
      let root=observer.roots.get(key);
      if(!root){root={key,equipmentId:node.id,state:node.state,originSeconds:0,episodes:0,referenceSeconds:0};observer.roots.set(key,root);}

      if(prev?.state!==node.state)root.episodes++;
      node.causes.set(key,root);
    }
  }
  const edges=[];
  for(const z of zones){
    const up=nodes.get(z.upstreamId),down=nodes.get(z.downstreamId);if(!up||!down||up===down)continue;
    if(chainBlockedStates.has(up.state)&&z.blockedGate)edges.push({from:down,to:up,zone:z.equipmentId||z.id});
    if(chainStarvedStates.has(down.state)&&z.emptyGate)edges.push({from:up,to:down,zone:z.equipmentId||z.id});
  }
  // Preserve provenance only across an uninterrupted symptom and its SAME gate.
  // An origin may already have recovered while the material/control effect lasts.
  for(const edge of edges){
    const prev=observer.previous.get(edge.to.id);
    if(prev?.state===edge.to.state&&prev.gates?.includes(edge.zone)){
      for(const [key,root] of prev.causes)edge.to.causes.set(key,root);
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
      for(const member of from.members)if(!to.members.has(member)){to.members.add(member);changed=true;}
      for(const [key,link] of from.links)if(!to.links.has(key)){to.links.set(key,link);changed=true;}
      to.continued ||= from.continued;
    }
    if(!changed)break;
  }
  const reference=nodes.get(observer.referenceId);
  if(reference)reference.continued=[...reference.causes.values()].some(root=>nodes.get(root.equipmentId)?.state!==root.state);
  observer.previous=nodes;
  observer.activeRoots=[...nodes.values()].filter(n=>chainIntrinsicStates.has(n.state)).map(n=>n.causes.get(n.id+':'+n.state));
  prepareEventChainInterval(observer,second);
  chargeEventChainInterval(observer,second,tickSeconds);
}
function prepareEventChainInterval(observer,second){
  observer.activeBucket=null;observer.activeHistory=null;observer.activeReferenceRoot=null;
  const reference=observer.previous.get(observer.referenceId);
  if(reference&&(reference.state==='FAILURE'||reference.state==='MICRO_STOP'||chainBlockedStates.has(reference.state)||chainStarvedStates.has(reference.state))){
    const keys=[...reference.causes.keys()].sort();
    const relation=keys.length===1?(reference.continued?'CONTINUED_GATE':'CONNECTED_GATE'):keys.length>1?'COMPETING_ORIGINS':'UNRESOLVED';
    const key=keys.length===1?keys[0]:relation;
    let bucket=observer.buckets.get(key);
    if(!bucket){bucket={key,relation,equipmentId:keys.length===1?reference.causes.get(keys[0]).equipmentId:null,state:keys.length===1?reference.causes.get(keys[0]).state:null,seconds:0,continuedSeconds:0,members:new Set(),links:new Map(),origins:new Set(),firstSecond:second,lastSecond:second};observer.buckets.set(key,bucket);}
    observer.activeBucket=bucket;observer.activeContinued=reference.continued;
    for(const member of reference.members)bucket.members.add(member);
    for(const [key,link] of reference.links)bucket.links.set(key,link);
    for(const root of keys)bucket.origins.add(root);
    if(keys.length===1)observer.activeReferenceRoot=reference.causes.get(keys[0]);
    const signature=key+':'+reference.state+':'+relation+':'+[...reference.members].sort().join(',');
    if(signature===observer.lastSignature&&observer.lastRecorded&&observer.history.length)observer.activeHistory=observer.history[observer.history.length-1];
    else if(observer.history.length<observer.historyLimit){observer.lastRecorded=true;observer.history.push({startSecond:second,endSecond:second,referenceState:reference.state,key,relation,members:[...reference.members],links:[...reference.links.values()],origins:keys});}
    else {observer.lastRecorded=false;observer.historyDropped++;}
    if(observer.lastRecorded)observer.activeHistory=observer.history[observer.history.length-1];
    observer.lastSignature=signature;
  }else observer.lastSignature=null;
}

function chargeEventChainInterval(observer,second,tickSeconds){
  for(const root of observer.activeRoots)root.originSeconds+=tickSeconds;
  observer.observedSeconds+=tickSeconds;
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
  return {schema:'LINE_EVENT_CHAINS_V1',referenceId:observer.referenceId,observedSeconds:observer.observedSeconds,referenceLossSeconds:observer.referenceLossSeconds,
    roots:[...observer.roots.values()].map(r=>({...r})),buckets:[...observer.buckets.values()].map(b=>({...b,members:[...b.members],links:[...b.links.values()].map(l=>({...l})),origins:[...b.origins]})),
    history:observer.history.map(h=>({...h,members:h.members.slice(),links:h.links.map(l=>({...l})),origins:h.origins.slice()})),historyLimit:observer.historyLimit,historyTruncated:observer.historyDropped>0,
    interpretation:'Exclusive constrained-state time of the reference; excludes running speed loss, ramps and planned/reference administrative stops. A connected gate supports a hypothesis. Continued effects retain provenance only while the same gate and symptom persist. Competing and unresolved time is counted once, never assigned in full to several origins. Zero reference impact does not by itself prove buffer absorption.'};
}
