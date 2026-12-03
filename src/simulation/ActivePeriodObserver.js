// Online, state-based corroboration of changing flow restrictions. This is not
// the retrospective active-period algorithm and never allocates production loss.
const activePeriodActiveStates=new Set(['RUNNING','FAILURE','MICRO_STOP','STARTING','RAMPING_UP','BACKUP_STOPPING']);
const activePeriodWaitingStates=new Set(['STARVED','WAITING_FOR_PRIME','BLOCKED','BACKUP_STOP','READY','IDLE']);
const activePeriodExcludedStates=new Set(['PLANNED_STOP','EMERGENCY_STOP','PAUSED','STOPPED','DISABLED','OFFLINE','INACTIVE']);
function activePeriodClass(state){return activePeriodActiveStates.has(state)?'ACTIVE':activePeriodWaitingStates.has(state)?'WAITING':activePeriodExcludedStates.has(state)?'EXCLUDED':'UNKNOWN';}
function activePeriodDiscontinuous(observer,second){return observer.lastEnd!==null&&Math.abs(second-observer.lastEnd)>Math.max(1e-7,Math.abs(second)*1e-10);}
function activePeriodRow(id){return {equipmentId:id,state:null,present:false,classification:'MISSING',activeSince:null,observedSeconds:0,activeSeconds:0,processingSeconds:0,repairSeconds:0,waitingSeconds:0,excludedSeconds:0,unknownSeconds:0,missingSeconds:0,activePeriods:0,longestActiveSeconds:0,soleIndicatorSeconds:0,tiedIndicatorSeconds:0};}
export function createActivePeriodObserver(){
  return {observedSeconds:0,soleSeconds:0,tiedSeconds:0,noActiveSeconds:0,indicatorTransitions:0,soleLeaderChanges:0,discontinuities:0,invalidIntervals:0,lastEnd:null,rows:new Map(),presentRows:[],activeRows:[],winners:[],signature:null,pendingSeconds:0,pendingEnd:null};
}
function selectActivePeriodIndicator(observer){
  let earliest=Infinity;const winners=[];
  for(const row of observer.activeRows){
    if(row.activeSince<earliest-1e-8){earliest=row.activeSince;winners.length=0;winners.push(row);}
    else if(Math.abs(row.activeSince-earliest)<=1e-8)winners.push(row);
  }
  const signature=JSON.stringify(winners.map(row=>row.equipmentId).sort());
  if(observer.signature!==null&&observer.signature!==signature)observer.indicatorTransitions++;
  if(observer.winners.length===1&&winners.length===1&&observer.winners[0].equipmentId!==winners[0].equipmentId)observer.soleLeaderChanges++;
  observer.signature=signature;observer.winners=winners;
}
// Called only when the causal observer already detects changed state/gate data.
// A productive-state -> repair-state transition preserves the active period.
export function prepareActivePeriodStates(observer,machines,second){
  const discontinuous=activePeriodDiscontinuous(observer,second);
  if(!discontinuous&&observer.presentRows.length===machines.length&&machines.every(m=>{const row=observer.rows.get(m.id);return row?.present&&row.state===m.state;}))return;
  flushActivePeriodTime(observer);
  if(discontinuous){observer.discontinuities++;observer.preparedDiscontinuityAt=second;}
  for(const row of observer.rows.values()){row.present=false;}
  const present=[];
  for(const machine of machines){
    let row=observer.rows.get(machine.id);
    if(!row){row=activePeriodRow(machine.id);observer.rows.set(machine.id,row);}
    const classification=activePeriodClass(machine.state);
    if(classification==='ACTIVE'&&(row.classification!=='ACTIVE'||discontinuous)){row.activeSince=second;row.activePeriods++;}
    else if(classification!=='ACTIVE')row.activeSince=null;
    row.state=machine.state;row.classification=classification;row.present=true;present.push(row);
  }
  for(const row of observer.rows.values())if(!row.present){row.classification='MISSING';row.activeSince=null;}
  observer.presentRows=present;observer.activeRows=present.filter(row=>row.classification==='ACTIVE');
  selectActivePeriodIndicator(observer);
}
export function chargeActivePeriodTime(observer,second,tickSeconds){
  if(!(tickSeconds>0)||!Number.isFinite(tickSeconds)||!Number.isFinite(second)){observer.invalidIntervals++;return;}
  if(activePeriodDiscontinuous(observer,second)&&observer.preparedDiscontinuityAt!==second){
    // No continuity is inferred through an unobserved gap or overlapping input.
    flushActivePeriodTime(observer);observer.discontinuities++;
    for(const row of observer.activeRows){row.activeSince=second;row.activePeriods++;}
    selectActivePeriodIndicator(observer);
  }
  observer.observedSeconds+=tickSeconds;
  if(observer.winners.length===1)observer.soleSeconds+=tickSeconds;
  else if(observer.winners.length>1)observer.tiedSeconds+=tickSeconds;
  else observer.noActiveSeconds+=tickSeconds;
  observer.pendingSeconds+=tickSeconds;observer.pendingEnd=second+tickSeconds;observer.lastEnd=second+tickSeconds;
  observer.preparedDiscontinuityAt=null;
}
function flushActivePeriodTime(observer){
  const seconds=observer.pendingSeconds;if(!seconds)return;
  for(const row of observer.rows.values()){
    if(row.classification==='MISSING'){row.missingSeconds+=seconds;continue;}
    row.observedSeconds+=seconds;
    if(row.classification==='ACTIVE'){
      row.activeSeconds+=seconds;
      if(row.state==='FAILURE'||row.state==='MICRO_STOP')row.repairSeconds+=seconds;else row.processingSeconds+=seconds;
      row.longestActiveSeconds=Math.max(row.longestActiveSeconds,observer.pendingEnd-row.activeSince);
    }else if(row.classification==='WAITING')row.waitingSeconds+=seconds;
    else if(row.classification==='EXCLUDED')row.excludedSeconds+=seconds;
    else row.unknownSeconds+=seconds;
  }
  for(const row of observer.winners)if(observer.winners.length===1)row.soleIndicatorSeconds+=seconds;else row.tiedIndicatorSeconds+=seconds;
  observer.pendingSeconds=0;
}
export function snapshotActivePeriods(observer){
  if(!observer)return undefined;flushActivePeriodTime(observer);
  const rows=[...observer.rows.values()];
  const unknown=rows.reduce((sum,row)=>sum+row.unknownSeconds,0),missing=rows.reduce((sum,row)=>sum+row.missingSeconds,0);
  return {schema:'ONLINE_ACTIVE_PERIODS_V1',method:'LONGEST_ELAPSED_ACTIVE_PERIOD',scope:'AUXILIARY_STATE_BASED_RESTRICTION_INDICATOR',observedSeconds:observer.observedSeconds,
    soleSeconds:observer.soleSeconds,tiedSeconds:observer.tiedSeconds,noActiveSeconds:observer.noActiveSeconds,indicatorTransitions:observer.indicatorTransitions,soleLeaderChanges:observer.soleLeaderChanges,
    current:{asOfSecond:observer.lastEnd,kind:observer.winners.length===1?'SOLE':observer.winners.length?'TIED':'NONE',equipmentIds:observer.winners.map(row=>row.equipmentId),elapsedActiveSeconds:observer.winners.length?Math.max(0,observer.lastEnd-observer.winners[0].activeSince):0},
    coverage:{complete:observer.observedSeconds>0&&rows.length>0&&unknown===0&&missing===0&&observer.discontinuities===0&&observer.invalidIntervals===0,unknownStateMachineSeconds:unknown,missingMachineSeconds:missing,discontinuities:observer.discontinuities,invalidIntervals:observer.invalidIntervals},
    machines:rows.map(row=>{const {present,classification,activeSince,...values}=row;return {...values,currentClass:classification,currentActiveSeconds:activeSince===null?0:Math.max(0,observer.lastEnd-activeSince),soleIndicatorShare:observer.observedSeconds?row.soleIndicatorSeconds/observer.observedSeconds:0,tiedIndicatorShare:observer.observedSeconds?row.tiedIndicatorSeconds/observer.observedSeconds:0};}).sort((a,b)=>b.soleIndicatorSeconds-a.soleIndicatorSeconds||b.tiedIndicatorSeconds-a.tiedIndicatorSeconds||a.equipmentId.localeCompare(b.equipmentId)),
    interpretation:'Online elapsed-active-period indicator, not the retrospective shifting-bottleneck method or proof of recoverable throughput. Processing and own repair are active; starvation/blocking/waiting are inactive; scheduled and administrative stops are excluded. Global sole, tied and no-active intervals partition observed time. Tied machine memberships and local active exposure overlap and must not be added as line loss. Use alongside physical event chains and intervention tests; partial-rate losses require separate evidence.'};
}
