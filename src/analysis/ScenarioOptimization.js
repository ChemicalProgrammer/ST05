import {scenarioMeanSummary} from './ScenarioStatistics.js';

const optimizationField = c => c.equipmentId+':'+c.path;
const optimizationContinuous = f => Number.isFinite(f.before)&&Number.isFinite(f.low)&&Number.isFinite(f.high)&&f.high>f.low&&!f.packageChanges&&!f.external&&!f.analysisOnly&&!f.path.startsWith('noiseProfile.reliability.')&&f.path!=='nominalRatePerSecond';

// These are mutually exclusive states of ONE reference machine. Backup and
// Prime counters are sub-states, and propagated downtime is never added again.
// Aggregate reports cannot identify timestamp-level root causes; preserve that
// limitation instead of presenting equipment exposure as additive line loss.
export function prioritizeScenarioLosses(diagnosis,controls,{coverage=.85}={}){
  const reference=diagnosis?.equipment?.find(e=>e.equipmentId===diagnosis.referenceId);
  const states=[['FAILURE','failureSeconds'],['MICROSTOP','microStopSeconds'],['STARVATION','starvedSeconds'],['BLOCKING','blockedSeconds']]
    .map(([kind,field])=>({kind,seconds:reference?.[field]})).filter(r=>Number.isFinite(r.seconds)&&r.seconds>0).sort((a,b)=>b.seconds-a.seconds);
  const total=states.reduce((n,r)=>n+r.seconds,0);let cumulative=0;
  for(const state of states){state.primary=cumulative<coverage;state.share=state.seconds/total;cumulative+=state.share;state.cumulativeShare=cumulative;}
  const observations=controls?.eventChainRounds||[],available=observations.filter(o=>o?.schema==='LINE_EVENT_CHAINS_V1'&&o.referenceId===diagnosis?.referenceId);
  const causalComplete=available.length>0&&available.length===(controls?.rounds||observations.length)&&available.every(o=>Number.isFinite(o.observedSeconds)&&o.observedSeconds>0&&(!controls?.durationSeconds||Math.abs(o.observedSeconds-controls.durationSeconds)<Math.max(1e-6,controls.durationSeconds*1e-7)));
  const incidentAccounting=causalComplete&&available.every(o=>o.incidentPolicy==='INCIDENT_ORIGIN_EXCLUSIVE_V1'&&Array.isArray(o.lossGroups));
  const groups=o=>incidentAccounting?o.lossGroups:o.buckets||[];
  const chains=[];let observedSeconds=0,historyTruncated=false;
  if(causalComplete){
    const grouped=new Map();
    for(const o of available){
      observedSeconds+=o.observedSeconds/available.length;historyTruncated ||= o.historyTruncated;
      for(const b of groups(o).filter(b=>b.seconds>0)){
        let row=grouped.get(b.key);
        if(!row){const {events,...metadata}=b;row={...metadata,seconds:0,continuedSeconds:0,originSeconds:0,episodes:0,members:new Set(),links:new Map(),origins:new Set()};grouped.set(b.key,row);}
        row.seconds+=b.seconds/available.length;row.continuedSeconds+=b.continuedSeconds/available.length;
        for(const link of b.links||[])row.links.set(link.from+'>'+link.to+':'+link.via,link);
        for(const id of b.members)row.members.add(id);for(const id of b.origins)row.origins.add(id);

      }
    }
    for(const row of grouped.values())for(const o of available){const root=(incidentAccounting?o.lossGroups:o.roots||[]).find(r=>r.key===row.key);row.originSeconds+=(root?.originSeconds||0)/available.length;row.episodes+=(root?.episodes||0)/available.length;}
    chains.push(...[...grouped.values()].map(r=>({...r,members:[...r.members],links:[...r.links.values()],origins:[...r.origins]})).sort((a,b)=>b.seconds-a.seconds));
    const chainTotal=chains.reduce((sum,r)=>sum+r.seconds,0);let fraction=0;
    for(const r of chains){r.primary=fraction<coverage;r.share=chainTotal?r.seconds/chainTotal:0;fraction+=r.share;r.cumulativeShare=fraction;}
  }
  const machines=diagnosis?.equipment||[],index=machines.findIndex(e=>e.equipmentId===diagnosis.referenceId);
  const zoneById=new Map((controls?.zones||[]).map(z=>[z.equipmentId,z]));
  const recommendations=(controls?.recommendations||[]).map(r=>{
    const z=zoneById.get(r.equipmentId),i=machines.findIndex(m=>m.equipmentId===(z?.downstreamId||r.equipmentId));
    const related=states.filter(s=>s.kind==='FAILURE'||s.kind==='MICROSTOP'?r.equipmentId===diagnosis.referenceId:s.kind==='STARVATION'?i<=index:i>=index);
    const linked=chains.filter(c=>c.equipmentId===r.equipmentId||(c.origins||[]).some(key=>key.startsWith(r.equipmentId+':'))||z&&c.members.includes(r.equipmentId));
    return {...r,lossPriority:causalComplete?linked.reduce((n,c)=>n+(c.primary?c.seconds:0),0):related.reduce((n,s)=>n+(s.primary?s.seconds:0),0),lossStates:related.map(s=>s.kind),lossChains:linked.map(c=>c.key)};
  }).sort((a,b)=>b.lossPriority-a.lossPriority);
  return {chains,causalComplete,incidentPolicy:incidentAccounting?'INCIDENT_ORIGIN_EXCLUSIVE_V1':null,catalogVersion:incidentAccounting?available[0].catalogVersion:null,incidentDetailTruncated:available.some(o=>o.incidentCoverage?.complete===false),observedRounds:available.length,expectedRounds:controls?.rounds||1,observedSeconds,historyTruncated,untransmittedOrigins:causalComplete?available.flatMap((o,i)=>(o.roots||[]).filter(r=>!groups(o).some(b=>b.seconds>0&&(b.origins||[]).includes(r.key))).map(r=>({...r,round:i+1}))):[],policy:causalComplete?'REFERENCE_CHAIN_PARETO_V2':'REFERENCE_LOSS_PARETO_V1',referenceId:diagnosis?.referenceId,coverage,totalSeconds:causalComplete?chains.reduce((n,c)=>n+c.seconds,0):total,referenceStateSeconds:total,states,recommendations,
    attribution:causalComplete?'CONNECTED_GATES_HYPOTHESES':'REFERENCE_STATES_ONLY_CAUSAL_CHAINS_UNVERIFIED',remainingCausesRetained:true,
    interpretation:'85% allocates the first experiments, not an exclusion rule. Propagated equipment losses and absorbed buffer occupancy are not added to reference loss. Aggregate observations do not establish root causes.'};
}

export function scenarioContinuousChanges(factors,levels,fixed=[]){
  const changes=fixed.map(c=>({...c}));
  factors.forEach((f,i)=>{
    const after=Number(((f.low+f.high)/2+levels[i]*(f.high-f.low)/2).toPrecision(12));
    if(after!==f.before){const {low,high,...change}=f;changes.push({...change,after});}
  });
  // Geometry is an atomic physical package only when a new section is present.
  // Operational controls keep their own Zero origin and have no package links.
  return changes.map(c=>{
    if(c.interventionType!=='ACCUMULATION')return c;
    const length=changes.some(x=>x.equipmentId===c.equipmentId&&x.path==='processData.geometry.lactMm');
    if(!length){const {packageId,packagePaths,interventionType,...control}=c;return {...control,originTier:'ZERO'};}
    return {...c,packagePaths:changes.filter(x=>x.equipmentId===c.equipmentId&&x.packageId===c.packageId).map(x=>x.path)};
  });
}

export function scenarioResponseSurfacePlan(design,fixed=[]){
  const factors=(design?.factors||[]).filter(optimizationContinuous);
  if(!factors.length||factors.length>3||factors.length!==design.factors.length)return {ready:false,reason:'CONTINUOUS_FACTORS_REQUIRED'};
  const n=factors.length;
  const points=[{kind:'CENTER',levels:Array(n).fill(0)}];
  for(let i=0;i<n;i++)for(const sign of [-1,1]){const levels=Array(n).fill(0);levels[i]=sign;points.push({kind:'AXIAL',levels});}
  return {ready:true,policy:'FACE_CENTERED_RESPONSE_SURFACE_V1',factors,fixed,points:points.map(p=>({...p,changes:scenarioContinuousChanges(factors,p.levels,fixed)}))};
}

export function scenarioCurvatureEvidence(corners,center,{confidenceLevel=.95,practicalOeePp=.01}={}){
  const rows=center?.roundMetrics||[],observations=corners||[];
  if(!rows.length||!observations.length)return {available:false,reason:'MATCHED_CENTER_REQUIRED'};
  const differences=[];
  for(const row of rows){
    const values=observations.map(o=>o.roundMetrics?.find(r=>r.seed===row.seed)?.oee);
    if(!Number.isFinite(row.oee)||values.some(v=>!Number.isFinite(v)))return {available:false,reason:'UNMATCHED_CENTER_SEEDS'};
    differences.push(row.oee-values.reduce((a,b)=>a+b,0)/values.length);
  }
  const summary=scenarioMeanSummary(differences,{confidenceLevel});
  if(!summary)return {available:false,reason:'MATCHED_REPLICATIONS_REQUIRED'};
  const evidence=summary.inferenceAvailable&&(summary.lower>0||summary.upper<0);
  return {available:true,contrast:'CENTER_MINUS_FACTORIAL_MEAN_OEE_PP',...summary,
    warrantsRsm:Math.abs(summary.mean)>=practicalOeePp&&(evidence||summary.standardDeviation===0),
    interpretation:'Paired center contrast detects aggregate curvature; opposing quadratic effects can cancel. Zero variance is descriptive only.'};
}

function optimizationSolve(matrix,vector){
  const n=vector.length,a=matrix.map((r,i)=>r.concat(vector[i]));
  for(let col=0;col<n;col++){
    let pivot=col;for(let i=col+1;i<n;i++)if(Math.abs(a[i][col])>Math.abs(a[pivot][col]))pivot=i;
    if(Math.abs(a[pivot][col])<1e-10)return null;
    [a[col],a[pivot]]=[a[pivot],a[col]];
    const divisor=a[col][col];for(let j=col;j<=n;j++)a[col][j]/=divisor;
    for(let i=0;i<n;i++)if(i!==col){const multiple=a[i][col];for(let j=col;j<=n;j++)a[i][j]-=multiple*a[col][j];}
  }
  return a.map(r=>r[n]);
}
const optimizationTerms=x=>[1,...x,...x.map(v=>v*v),...x.flatMap((v,i)=>x.slice(i+1).map(w=>v*w))];
export function fitScenarioResponseSurface(plan,observations){
  const rows=observations.filter(r=>r.feasible!==false&&r.levels?.length===plan.factors.length&&Number.isFinite(r.oee));
  const count=optimizationTerms(Array(plan.factors.length).fill(0)).length;
  if(rows.length<count)return {available:false,reason:'INSUFFICIENT_SURFACE_POINTS'};
  const xs=rows.map(r=>optimizationTerms(r.levels)),matrix=Array.from({length:count},(_,i)=>Array.from({length:count},(_,j)=>xs.reduce((s,x)=>s+x[i]*x[j],0)));
  const coefficients=optimizationSolve(matrix,Array.from({length:count},(_,i)=>xs.reduce((s,x,j)=>s+x[i]*rows[j].oee,0)));
  if(!coefficients||coefficients.some(c=>!Number.isFinite(c)))return {available:false,reason:'SINGULAR_SURFACE'};
  const predict=x=>optimizationTerms(x).reduce((sum,v,i)=>sum+v*coefficients[i],0);
  // Bounded grid plus local coordinate refinement avoids extrapolation or
  // assuming the fitted quadratic is concave. Every proposal is simulated.
  let best={levels:Array(plan.factors.length).fill(0),predictedOee:-Infinity};
  function visit(levels){if(levels.length===plan.factors.length){const y=predict(levels);if(y>best.predictedOee)best={levels,predictedOee:y};return;}for(const v of [-1,-.5,0,.5,1])visit([...levels,v]);}visit([]);
  for(const step of [.1,.02,.004])for(let pass=0;pass<8;pass++){
    let improved=false;for(let i=0;i<plan.factors.length;i++)for(const sign of [-1,1]){const x=best.levels.slice();x[i]=Math.max(-1,Math.min(1,x[i]+step*sign));const y=predict(x);if(y>best.predictedOee+1e-10){best={levels:x,predictedOee:y};improved=true;}}if(!improved)break;
  }
  const residualRmse=Math.sqrt(rows.reduce((s,r)=>s+(r.oee-predict(r.levels))**2,0)/rows.length);
  return {available:true,coefficients,residualRmse,observations:rows.length,...best,changes:scenarioContinuousChanges(plan.factors,best.levels,plan.fixed),interpretation:'Local quadratic estimate inside tested bounds. Predicted OEE is not a simulation result or a global optimum.'};
}

export function scenarioSensitivityPlan(changes,factors,{fraction=.05,limit=6}={}){
  const trials=[];
  for(const f of factors.filter(optimizationContinuous)){
    const c=changes.find(c=>optimizationField(c)===optimizationField(f));if(!c)continue;
    for(const sign of [-1,1]){
      const after=Math.max(f.low,Math.min(f.high,c.after+sign*fraction*(f.high-f.low)));
      if(after===c.after)continue;
      trials.push({equipmentId:c.equipmentId,path:c.path,after,changes:changes.map(x=>optimizationField(x)===optimizationField(c)?{...x,after}:x)});
    }
  }
  return {policy:'LOCAL_TOLERANCE_SENSITIVITY_V1',fraction,trials:trials.slice(0,limit),interpretation:'Local perturbations of 5% of the tested range, not measured installation tolerances.'};
}

// Practical ties favor a broader tested operating neighborhood, then fewer
// purchased interventions. Tolerance is in OEE percentage points, not percent.
export function selectRobustScenarioCandidate(items,baseline,{toleranceOeePp=.01}={}){
  const valid=items.filter(row=>Number.isFinite(row.result?.oee)&&Number.isFinite(row.result?.throughput)&&Number.isFinite(row.result?.overflowUnits)&&row.result.overflowUnits<=baseline.overflowUnits+1e-6&&row.result.oee>=baseline.oee-1e-9);
  const top=valid.slice().sort((a,b)=>b.result.oee-a.result.oee||b.result.throughput-a.result.throughput)[0];
  if(!top)return null;
  const tied=valid.filter(r=>top.result.oee-r.result.oee<=toleranceOeePp);
  const cost=row=>row.changes.some(c=>c.interventionType==='REPLACEMENT')?2:row.changes.some(c=>c.interventionType==='ACCUMULATION')?1:0;
  tied.sort((a,b)=>{
    if(Number.isFinite(a.sensitivityWorstOee)&&Number.isFinite(b.sensitivityWorstOee)&&Math.abs(a.sensitivityWorstOee-b.sensitivityWorstOee)>toleranceOeePp)return b.sensitivityWorstOee-a.sensitivityWorstOee;
    return cost(a)-cost(b)||a.changes.length-b.changes.length||b.result.oee-a.result.oee;
  });
  return tied[0];
}

export const SCENARIO_WORKFLOW_STEPS=Object.freeze([
  {id:'PARETO',en:'Prioritize losses (Pareto)',es:'Priorizar pérdidas (Pareto)'},
  {id:'FACTORS',en:'Translate observations into factors',es:'Traducir observaciones a factores'},
  {id:'SCREENING',en:'Screen candidates and interactions',es:'Cribar candidatos e interacciones'},
  {id:'EFFECTS',en:'Analyze effects and curvature',es:'Analizar efectos y curvatura'},
  {id:'RSM',en:'Refine the response surface',es:'Afinar con superficie de respuesta'},
  {id:'ROBUSTNESS',en:'Evaluate robustness and sensitivity',es:'Evaluar robustez y sensibilidad'},
  {id:'CONFIRMATION',en:'Confirm and observe again',es:'Confirmar y volver a observar'}
]);
export function createScenarioWorkflow(now=0){
  return {version:1,state:'RUNNING',startedAt:now,currentId:null,batch:null,steps:SCENARIO_WORKFLOW_STEPS.map((step,i)=>({...step,number:i+1,state:'PENDING',elapsedMs:0,detail:''}))};
}
export function advanceScenarioWorkflow(workflow,id,now,detail='',state='RUNNING'){
  const step=workflow.steps.find(s=>s.id===id);if(!step)throw Error('UNKNOWN_SCENARIO_WORKFLOW_STEP');
  const previous=workflow.steps.find(s=>s.id===workflow.currentId);
  if(previous&&previous!==step&&previous.state==='RUNNING'){previous.elapsedMs+=Math.max(0,now-previous.activeSince);previous.state='COMPLETED';delete previous.activeSince;}
  if(step.state!=='RUNNING'&&state==='RUNNING')step.activeSince=now;
  if(step.state==='RUNNING'&&state!=='RUNNING'){step.elapsedMs+=Math.max(0,now-step.activeSince);delete step.activeSince;}
  step.state=state;step.detail=detail;workflow.currentId=state==='RUNNING'?id:null;
  return step;
}
export function finishScenarioWorkflow(workflow,state,now){
  const current=workflow.steps.find(s=>s.id===workflow.currentId);
  if(current?.state==='RUNNING'){current.elapsedMs+=Math.max(0,now-current.activeSince);current.state=state==='COMPLETED'?'COMPLETED':state;delete current.activeSince;}
  workflow.steps.filter(s=>s.state==='PENDING').forEach(s=>s.state=state==='COMPLETED'?'SKIPPED':'NOT_RUN');
  workflow.state=state;workflow.currentId=null;workflow.finishedAt=now;
  return workflow;
}

// Keep independent references intact and protect different factor sets from a
// misleading short-window winner. Only a small pool reaches the longer pilot.
export function selectCombinedPilotCandidates(rank,required=[],limit=4){
  const ordered=rank.slice().sort((a,b)=>(b.metrics?.oee??b.oee)-(a.metrics?.oee??a.oee)||a.groups.length-b.groups.length),chosen=[...new Set(required)];
  const key=row=>new Set(row.groups.flatMap(g=>g.changes.map(c=>c.equipmentId+':'+c.path)));
  const distance=(a,b)=>{const x=key(a),y=key(b);return 1-[...x].filter(k=>y.has(k)).length/Math.max(1,new Set([...x,...y]).size);};
  const add=row=>{if(row&&!chosen.includes(row)&&chosen.length<limit)chosen.push(row);};
  add(ordered[0]);
  while(chosen.length<limit){
    const remaining=ordered.filter(r=>!chosen.includes(r));if(!remaining.length)break;
    const diverse=remaining.find(r=>chosen.every(c=>distance(r,c)>=.5));add(diverse||remaining[0]);
  }
  return chosen;
}
export function scenarioCandidateRejection(base,candidate,check,original=false){
  if(!candidate||!Number.isFinite(candidate.oee)||!Number.isFinite(candidate.throughput))return 'MISSING_CANDIDATE_METRICS';
  if(!Number.isFinite(base?.overflowUnits)||!Number.isFinite(candidate.overflowUnits))return 'MISSING_OVERFLOW_EVIDENCE';
  if(candidate.overflowUnits>base.overflowUnits+1e-6)return 'OVERFLOW_REGRESSION';
  if(candidate.oee<base.oee-1e-9)return 'OEE_REGRESSION';
  if(original&&candidate.oee<=base.oee)return 'NO_ORIGINAL_OEE_GAIN';
  if(original&&candidate.throughput<base.throughput-1e-9)return 'THROUGHPUT_REGRESSION';
  return check?.passed===false?check.reason||'IMPROVEMENT_NOT_CONFIRMED':null;
}

// Reuse a prefix of confirmation seeds without mixing the aggregate from all
// confirmation replications with a smaller attribution experiment.
export function scenarioContributionReference(value,run){
  const rows=value?.roundMetrics;
  if(!Array.isArray(rows)||value.durationSeconds!==run.durationSeconds||value.scenarioFidelity!==run.scenarioFidelity||!Number.isInteger(run.rounds)||run.rounds<2)return null;
  const selected=Array.from({length:run.rounds},(_,i)=>rows.find(r=>r.seed===((Number(run.seed)+i)>>>0)));
  if(selected.some(r=>!r||r.durationSeconds!==run.durationSeconds||!Number.isFinite(r.oee)||!Number.isFinite(r.throughput)))return null;
  return {durationSeconds:run.durationSeconds,unitOfFlow:value.unitOfFlow,scenarioFidelity:run.scenarioFidelity,
    oee:selected.reduce((n,r)=>n+r.oee/selected.length,0),throughput:selected.reduce((n,r)=>n+r.throughput/selected.length,0),
    overflowUnits:rows.length===selected.length||value.overflowUnits===0?value.overflowUnits:null,
    roundMetrics:selected.map(r=>({...r})),sourceReplications:rows.length,comparisonBasis:'MATCHED_CONFIRMATION_SEED_PREFIX'};
}
