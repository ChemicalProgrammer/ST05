import {observerStateEvent} from '../simulation/ObserverEventCatalog.js';

const observationKey=event=>JSON.stringify([event.equipmentId,event.catalogId]);
const observationSeconds=value=>Number.isFinite(value)&&value>0?value:0;
function observationLetter(index){let label='';for(let n=index+1;n;n=Math.floor((n-1)/26))label=String.fromCharCode(65+(n-1)%26)+label;return label;}

// Local event exposure and exclusive reference loss are separate measures.
// Relations group repeated incidents by their observed origin, not by coinciding
// catalogue labels or the first timestamp. Missing detail is never reconstructed.
export function summarizeObservationTables(rounds,{expectedRounds=rounds?.length||1}={}){
  const sources=(rounds||[]).map(r=>r.eventChains).filter(c=>c?.incidentPolicy==='INCIDENT_ORIGIN_EXCLUSIVE_V1'&&Array.isArray(c.catalogObservations));
  const divisor=sources.length||1,events=new Map(),relations=new Map(),origins=new Map();
  let relationsComplete=sources.length>0&&sources.length===expectedRounds;
  function eventTime(map,event,seconds){
    const key=observationKey(event);let row=map.get(key);
    if(!row){row={key,equipmentId:event.equipmentId,catalogId:event.catalogId,seconds:0};map.set(key,row);}row.seconds+=observationSeconds(seconds);
  }
  for(const source of sources){
    const local=new Map(),grouped=new Map();
    for(const event of source.catalogObservations)if(event.measure==='SECONDS'&&event.seconds>0){eventTime(events,event,event.seconds);eventTime(local,event,event.seconds);}
    const full=source.eventExposurePolicy==='GROUPED_LOCAL_EXPOSURE_V1'&&Array.isArray(source.lossGroups)&&source.lossGroups.every(g=>Array.isArray(g.events));
    const groups=(source.lossGroups||[]).map(g=>({...g,events:full?g.events:[]}));
    if(!full){
      relationsComplete &&= source.incidentCoverage?.complete===true&&Array.isArray(source.incidents)&&source.incidents.every(i=>!i.observationDetailsTruncated);
      const byKey=new Map(groups.map(g=>[g.key,g]));
      for(const incident of source.incidents||[]){
        let group=byKey.get(incident.key);
        if(!group){group={...incident,seconds:0,events:[]};byKey.set(incident.key,group);groups.push(group);}
        for(const event of incident.observations||[])if(event.measure==='SECONDS')group.events.push(event);
      }
    }
    for(const root of [...(source.roots||[]),...(source.lossGroups||[])])if(root.equipmentId){
      const catalogId=root.catalogId||observerStateEvent(root.state)||'U_STOP';origins.set(root.key,observationKey({...root,catalogId}));
    }
    for(const group of groups){
      let relation=relations.get(group.key);
      if(!relation){relation={key:group.key,equipmentId:group.equipmentId,catalogId:group.catalogId,role:group.role,eventTimes:new Map(),originKeys:new Set(),referenceSeconds:0};relations.set(group.key,relation);}
      relation.referenceSeconds+=observationSeconds(group.seconds)/divisor;
      for(const key of group.origins||[])relation.originKeys.add(key);
      for(const event of group.events){if(!observationSeconds(event.seconds))continue;eventTime(relation.eventTimes,event,event.seconds/divisor);eventTime(grouped,event,event.seconds);}
    }
    if(local.size!==grouped.size||[...local].some(([key,event])=>Math.abs(event.seconds-(grouped.get(key)?.seconds||0))>Math.max(1e-7,event.seconds*1e-9)))relationsComplete=false;
  }
  const eventRows=[...events.values()].sort((a,b)=>b.seconds-a.seconds||a.key.localeCompare(b.key)).map((e,i)=>({...e,id:observationLetter(i),seconds:e.seconds/divisor}));
  const byEvent=new Map(eventRows.map(e=>[e.key,e]));
  const relationRows=[...relations.values()].filter(r=>r.eventTimes.size).map(r=>{
    const linked=[...r.eventTimes.values()].map(e=>({eventId:byEvent.get(e.key)?.id,key:e.key,seconds:e.seconds})).filter(e=>e.eventId).sort((a,b)=>a.eventId.length-b.eventId.length||a.eventId.localeCompare(b.eventId));
    const known=['TRIGGER','CONTROL_HYPOTHESIS','SCHEDULED'].includes(r.role)&&r.equipmentId;
    const causeKeys=known?[observationKey(r)]:r.role==='CONCURRENT'?[...r.originKeys].map(key=>origins.get(key)).filter(Boolean):[];
    return {key:r.key,role:r.role,eventIds:linked.map(e=>e.eventId),events:linked,seconds:linked.reduce((sum,e)=>sum+e.seconds,0),referenceSeconds:r.referenceSeconds,causeEventIds:[...new Set(causeKeys.map(key=>byEvent.get(key)?.id).filter(Boolean))],causeStatus:r.role==='CONCURRENT'?'CONCURRENT':known?'PROPOSED':'UNRESOLVED'};
  }).sort((a,b)=>b.seconds-a.seconds||a.key.localeCompare(b.key)).map((r,i)=>({...r,id:'R'+(i+1)}));
  return {schema:'LINE_OBSERVATION_TABLES_V1',aggregation:'MEAN_PER_OBSERVED_ROUND',observedRounds:sources.length,expectedRounds,eventsComplete:sources.length>0&&sources.length===expectedRounds,relationsComplete,events:eventRows,relations:relationRows};
}
