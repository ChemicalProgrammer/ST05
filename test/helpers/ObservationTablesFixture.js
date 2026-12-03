// Downstream failure A blocks the reference B; later upstream failure C
// starves the same reference D. Local exposures overlap within each chain.
export function observationTablesFixture(){
 const event=(equipmentId,catalogId,minutes)=>({equipmentId,catalogId,measure:'SECONDS',role:catalogId==='F01'?'TRIGGER':'PROPAGATED',seconds:minutes*60,count:1,units:0});
 const events=[event('A','F01',204),event('R','F06',105),event('C','F01',90),event('R','F05',84)];
 const group=(equipmentId,list,loss)=>({key:equipmentId+':FAILURE',equipmentId,state:'FAILURE',catalogId:'F01',role:'TRIGGER',seconds:loss*60,originSeconds:list[0].seconds,episodes:1,continuedSeconds:0,events:list.map(e=>({...e})),members:[equipmentId,'R'],links:[],origins:[equipmentId+':FAILURE']});
 const lossGroups=[group('A',events.slice(0,2),105),group('C',events.slice(2),84)];
 return {schema:'LINE_EVENT_CHAINS_V1',incidentPolicy:'INCIDENT_ORIGIN_EXCLUSIVE_V1',eventExposurePolicy:'GROUPED_LOCAL_EXPOSURE_V1',referenceId:'R',observedSeconds:300*60,referenceLossSeconds:189*60,catalogObservations:events,lossGroups,
  roots:lossGroups.map(g=>({...g,referenceSeconds:g.seconds})),buckets:lossGroups,history:[],incidentCoverage:{complete:true,recorded:2,omitted:0},
  incidents:lossGroups.map((g,i)=>({id:'I'+(i+1),key:g.key,equipmentId:g.equipmentId,catalogId:g.catalogId,role:g.role,state:g.state,parentIncidentIds:[],startSecond:i?204*60:0,endSecond:i?294*60:204*60,originSeconds:g.originSeconds,referenceLossSeconds:g.seconds,observations:g.events,observationDetailsTruncated:false}))};
}
