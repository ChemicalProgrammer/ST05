import {scenarioMeanSummary,scenarioStudentTPValue,scenarioHolmAdjust} from './ScenarioStatistics.js';

const mechanismDOEClone=value=>JSON.parse(JSON.stringify(value));
const mechanismDOETerm=(factors,source='MAIN_EFFECT',priority=0)=>({id:factors.length?factors.map(i=>'x'+i).join(':'):'intercept',factors,source,priority});
const mechanismDOERow=(levels,terms)=>terms.map(term=>term.factors.reduce((value,index)=>value*levels[index],1));
const mechanismDOEDot=(a,b)=>a.reduce((sum,value,index)=>sum+value*b[index],0);

function mechanismDOERank(rows){
  if(!rows.length)return 0;
  const matrix=rows.map(row=>row.slice()),n=matrix[0].length;let rank=0;
  for(let column=0;column<n&&rank<matrix.length;column++){
    let pivot=rank;for(let row=rank+1;row<matrix.length;row++)if(Math.abs(matrix[row][column])>Math.abs(matrix[pivot][column]))pivot=row;
    if(Math.abs(matrix[pivot][column])<1e-9)continue;
    [matrix[pivot],matrix[rank]]=[matrix[rank],matrix[pivot]];
    const scale=matrix[rank][column];for(let j=column;j<n;j++)matrix[rank][j]/=scale;
    for(let row=rank+1;row<matrix.length;row++){const multiplier=matrix[row][column];for(let j=column;j<n;j++)matrix[row][j]-=multiplier*matrix[rank][j];}
    rank++;
  }
  return rank;
}
function mechanismDOEInverse(matrix){
  const n=matrix.length,a=matrix.map((row,i)=>row.concat(Array.from({length:n},(_,j)=>i===j?1:0)));
  for(let column=0;column<n;column++){
    let pivot=column;for(let row=column+1;row<n;row++)if(Math.abs(a[row][column])>Math.abs(a[pivot][column]))pivot=row;
    if(Math.abs(a[pivot][column])<1e-10)return null;
    [a[pivot],a[column]]=[a[column],a[pivot]];
    const scale=a[column][column];for(let j=0;j<2*n;j++)a[column][j]/=scale;
    for(let row=0;row<n;row++)if(row!==column){const multiplier=a[row][column];for(let j=0;j<2*n;j++)a[row][j]-=multiplier*a[column][j];}
  }
  return a.map(row=>row.slice(n));
}
function mechanismDOEInformation(rows){return rows[0].map((_,i)=>rows[0].map((_,j)=>rows.reduce((sum,row)=>sum+row[i]*row[j],0)));}
function mechanismDOEAliases(rows,terms){
  const matrix=rows.map(row=>row.slice()),pivots=[];let rank=0;
  for(let column=0;column<terms.length&&rank<matrix.length;column++){
    let pivot=rank;for(let row=rank+1;row<matrix.length;row++)if(Math.abs(matrix[row][column])>Math.abs(matrix[pivot][column]))pivot=row;
    if(Math.abs(matrix[pivot][column])<1e-9)continue;
    [matrix[pivot],matrix[rank]]=[matrix[rank],matrix[pivot]];const scale=matrix[rank][column];
    for(let j=0;j<terms.length;j++)matrix[rank][j]/=scale;
    for(let row=0;row<matrix.length;row++)if(row!==rank){const m=matrix[row][column];for(let j=0;j<terms.length;j++)matrix[row][j]-=m*matrix[rank][j];}
    pivots.push(column);rank++;
  }
  return terms.map((_,free)=>free).filter(column=>!pivots.includes(column)).map(free=>({reason:'FEASIBLE_REGION_LINEAR_DEPENDENCE',terms:[{id:terms[free].id,coefficient:1},...pivots.map((column,row)=>({id:terms[column].id,coefficient:-matrix[row][free]})).filter(term=>Math.abs(term.coefficient)>1e-9)]}));
}
function mechanismDOECompatible(groups){
  const fields=new Map(),replacements=new Map();
  for(const group of groups)for(const change of group.changes){
    const field=JSON.stringify([change.equipmentId,change.path]);
    if(fields.has(field)&&fields.get(field)!==change.after)return false;fields.set(field,change.after);
    if(change.interventionType==='REPLACEMENT'){
      const target=change.targetId||change.packageId;
      if(replacements.has(change.equipmentId)&&replacements.get(change.equipmentId)!==target)return false;replacements.set(change.equipmentId,target);
    }
  }
  return true;
}
function mechanismDOELinks(group){
  const matches=[...(group.mechanismMatches||[]),...(group.changes||[]).flatMap(change=>change.mechanismMatches||[])];
  return new Set([...(group.mechanismIds||[]),...matches.flatMap(match=>[match.relationKey,match.mechanismId].filter(Boolean))]);
}
function mechanismDOEPrimaryPairs(groups,requested){
  if(requested===false)return [];
  if(Array.isArray(requested))return requested.map(factors=>({factors:Array.isArray(factors)?factors:factors.factors,priority:40,source:'CROSS_PRIMARY_MECHANISMS'}));
  const matches=groups.map(group=>[...(group.mechanismMatches||[]),...(group.changes||[]).flatMap(change=>change.mechanismMatches||[])]);
  const typed=matches.some(rows=>rows.some(row=>typeof row.role==='string'));
  const primary=[],causes=new Set();
  const causeKey=(row,index)=>row.relationKey||row.relationId||row.mechanismId||(row.causeEventIds?.length?JSON.stringify(row.causeEventIds):'group:'+index);
  for(let i=0;i<groups.length&&primary.length<3;i++){
    if(!typed){primary.push(i);continue;}
    const origin=matches[i].find(row=>['ORIGIN','DIRECT_CONTROL'].includes(row.role)&&!causes.has(causeKey(row,i)));
    if(origin){causes.add(causeKey(origin,i));primary.push(i);}
  }
  return primary.flatMap((factor,i)=>primary.slice(i+1).map(other=>({factors:[factor,other],priority:40,source:'CROSS_PRIMARY_MECHANISMS'})));
}
function mechanismDOEInteractions(groups,requested){
  if(Array.isArray(requested))return requested.map(term=>Array.isArray(term)?{factors:term,priority:100,source:'PREDECLARED'}:{...term,source:term.source||'PREDECLARED'});
  const candidates=[];
  for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++){
    const left=mechanismDOELinks(groups[i]),right=mechanismDOELinks(groups[j]);
    const sameMechanism=[...left].some(key=>right.has(key));
    const sameEquipment=groups[i].changes.some(a=>groups[j].changes.some(b=>a.equipmentId===b.equipmentId));
    if(requested==='all'||groups.length<=4||sameMechanism||sameEquipment)candidates.push({factors:[i,j],priority:sameMechanism?30:sameEquipment?20:10,source:sameMechanism?'SHARED_MECHANISM':sameEquipment?'SHARED_EQUIPMENT':'SMALL_DESIGN_ALL_PAIRS'});
  }
  return candidates;
}

// Approximate D-optimal selection. The baseline is mandatory. A pivoted row
// basis first guarantees rank; leverage additions and deterministic exchanges
// improve det(X'X). This is conditional on the declared model, not a global
// optimum, and does not assume observations within one seed are independent.
function mechanismDOESelect(rows,count,mandatoryIndices=[0]){
  const selected=[...new Set([0,...mandatoryIndices])],forced=new Set(selected),basis=[];
  if(selected.length>count||selected.some(i=>!Number.isInteger(i)||i<0||i>=rows.length))return null;
  for(const index of selected){
    const residual=rows[index].slice();for(const unit of basis){const projection=mechanismDOEDot(residual,unit);for(let j=0;j<residual.length;j++)residual[j]-=projection*unit[j];}
    const norm=mechanismDOEDot(residual,residual);if(norm>1e-12)basis.push(residual.map(x=>x/Math.sqrt(norm)));
  }
  while(basis.length<rows[0].length){
    if(selected.length>=count)return null;
    let best=-1,bestNorm=-1,bestVector;
    for(let i=0;i<rows.length;i++)if(!selected.includes(i)){
      const vector=rows[i].slice();for(const unit of basis){const projection=mechanismDOEDot(vector,unit);for(let j=0;j<vector.length;j++)vector[j]-=projection*unit[j];}
      const norm=mechanismDOEDot(vector,vector);if(norm>bestNorm+1e-10){best=i;bestNorm=norm;bestVector=vector;}
    }
    if(best<0||bestNorm<1e-12)return null;
    selected.push(best);basis.push(bestVector.map(x=>x/Math.sqrt(bestNorm)));
  }
  while(selected.length<count){
    const inverse=mechanismDOEInverse(mechanismDOEInformation(selected.map(i=>rows[i])));if(!inverse)return null;
    let best=-1,score=-Infinity;
    for(let i=0;i<rows.length;i++)if(!selected.includes(i)){const leverage=mechanismDOEDot(rows[i],inverse.map(row=>mechanismDOEDot(row,rows[i])));if(leverage>score+1e-10){best=i;score=leverage;}}
    if(best<0)break;selected.push(best);
  }
  for(let pass=0;pass<8;pass++){
    const inverse=mechanismDOEInverse(mechanismDOEInformation(selected.map(i=>rows[i])));if(!inverse)return null;
    const unselected=rows.map((row,index)=>({row,index})).filter(row=>!selected.includes(row.index));
    for(const point of unselected)point.leverage=mechanismDOEDot(point.row,inverse.map(row=>mechanismDOEDot(row,point.row)));
    let bestGain=1+1e-8,bestSlot=-1,bestCandidate=-1;
    for(let slot=0;slot<selected.length;slot++){
      if(forced.has(selected[slot]))continue;
      const old=rows[selected[slot]],transformed=inverse.map(row=>mechanismDOEDot(row,old)),leverage=mechanismDOEDot(old,transformed);
      for(const point of unselected){const cross=mechanismDOEDot(point.row,transformed),gain=(1-leverage)*(1+point.leverage)+cross*cross;if(gain>bestGain){bestGain=gain;bestSlot=slot;bestCandidate=point.index;}}
    }
    if(bestSlot<0)break;selected[bestSlot]=bestCandidate;
  }
  return selected.sort((a,b)=>a-b);
}

export function designMechanismPackages(groups,{maxDesignPoints=24,maxFactors=12,validateCombination,interactions,includeSingletons=true,diagnosticPairs}={}){
  const result={policy:'MECHANISM_PACKAGE_DOE_V1',ready:false,status:null,type:null,factors:[],designPoints:[],model:null,deferredInteractions:[],excludedCombinations:0,baseIncluded:false};
  if(!Number.isInteger(maxDesignPoints)||maxDesignPoints<2||!Number.isInteger(maxFactors)||maxFactors<1||maxFactors>12)return {...result,status:'INVALID_DESIGN_BUDGET'};
  if(typeof includeSingletons!=='boolean'||diagnosticPairs!==undefined&&diagnosticPairs!==true&&diagnosticPairs!==false&&diagnosticPairs!=='auto'&&!Array.isArray(diagnosticPairs))return {...result,status:'INVALID_DIAGNOSTIC_POINT_OPTIONS'};
  if(!Array.isArray(groups)||!groups.length||groups.some(g=>!Array.isArray(g.changes)||!g.changes.length||g.changes.some(c=>!c.equipmentId||!c.path||c.after===undefined||typeof c.after==='number'&&!Number.isFinite(c.after))))return {...result,status:'INVALID_PACKAGE_FACTORS'};
  if(groups.length>maxFactors)return {...result,status:'FACTOR_BUDGET_REQUIRED',factorCount:groups.length,maxFactors};
  const k=groups.length,candidates=[];
  result.factors=groups.map((group,i)=>({id:'package.'+i,path:'package.'+i,groupIndex:i,type:'BINARY_ATOMIC_PACKAGE',low:0,high:1,tier:group.tier,equipmentId:group.changes[0].equipmentId,changePaths:group.changes.map(c=>({equipmentId:c.equipmentId,path:c.path})),mechanismKeys:[...mechanismDOELinks(group)],interpretation:'Absent versus present physical package; individual bundled parameter effects are not separately identified.'}));
  for(let mask=0;mask<2**k;mask++){
    const groupIndices=groups.map((_,i)=>i).filter(i=>mask&(1<<i)),selected=groupIndices.map(i=>groups[i]);
    let feasible=mechanismDOECompatible(selected);
    if(feasible&&typeof validateCombination==='function')try{const check=validateCombination(mechanismDOEClone(selected));feasible=check!==false&&check?.feasible!==false;}catch(_){feasible=false;}
    if(!feasible){result.excludedCombinations++;continue;}
    candidates.push({index:mask,levels:groups.map((_,i)=>mask&(1<<i)?1:-1),groupIndices,changes:mechanismDOEClone(selected.flatMap(g=>g.changes))});
  }
  if(candidates[0]?.index!==0)return {...result,status:'BASELINE_INFEASIBLE'};
  const terms=[mechanismDOETerm([]),...groups.map((_,i)=>mechanismDOETerm([i]))],mainRows=candidates.map(p=>mechanismDOERow(p.levels,terms));
  const mainRank=mechanismDOERank(mainRows);
  if(mainRank<terms.length)return {...result,status:'MAIN_EFFECTS_NOT_IDENTIFIABLE',candidateCount:candidates.length,model:{terms,rank:mainRank,parameterCount:terms.length,estimable:false,aliases:mechanismDOEAliases(mainRows,terms)}};
  if(terms.length>maxDesignPoints)return {...result,status:'DESIGN_BUDGET_INSUFFICIENT',requiredMinPoints:terms.length,candidateCount:candidates.length};
  const full=k<=4&&candidates.length===2**k&&candidates.length<=maxDesignPoints;
  const pointBudget=Math.min(maxDesignPoints,candidates.length),mainCount=terms.length;
  // In a custom design, reserve up to two points for descriptive model adequacy
  // instead of spending every available point on another interaction term.
  // All main effects stay; if their count exhausts the budget, expose the limit.
  const modelTermBudget=full?maxDesignPoints:Math.max(mainCount,pointBudget-2);
  const pairProbes=mechanismDOEPrimaryPairs(groups,diagnosticPairs),requested=[...mechanismDOEInteractions(groups,interactions),...pairProbes],seen=new Set();
  for(const candidate of requested.sort((a,b)=>(b.required===true)-(a.required===true)||(b.priority||0)-(a.priority||0))){
    const indices=candidate.factors?.slice().sort((a,b)=>a-b);
    if(indices?.length!==2||indices[0]===indices[1]||indices.some(i=>!Number.isInteger(i)||i<0||i>=k))return {...result,status:'INVALID_INTERACTION_SPECIFICATION'};
    const term=mechanismDOETerm(indices,candidate.source,candidate.priority),key=term.id;if(seen.has(key))continue;seen.add(key);
    const augmented=terms.concat(term),rank=mechanismDOERank(candidates.map(point=>mechanismDOERow(point.levels,augmented)));
    const reason=rank<augmented.length?'ALIASED_BY_FEASIBLE_REGION':augmented.length>maxDesignPoints?'DESIGN_BUDGET_INSUFFICIENT':augmented.length>modelTermBudget?'MODEL_ADEQUACY_RESERVE':null;
    if(reason){result.deferredInteractions.push({...term,reason});if(candidate.required)return {...result,status:'REQUIRED_INTERACTION_NOT_ESTIMABLE',candidateCount:candidates.length};}else terms.push(term);
  }
  const byMask=new Map(candidates.map((point,i)=>[point.index,i])),mandatory=[0];
  const singletonPoints=includeSingletons?groups.map((_,i)=>({factorIndex:i,index:2**i,feasible:byMask.has(2**i)})):[];
  for(const point of singletonPoints)if(point.feasible)mandatory.push(byMask.get(point.index));
  const pairPoints=pairProbes.map(probe=>{const factors=probe.factors?.slice().sort((a,b)=>a-b),index=factors.reduce((mask,i)=>mask|(1<<i),0),modelIncluded=terms.some(term=>term.factors.join(',')===factors.join(',')),feasible=byMask.has(index);if(modelIncluded&&feasible)mandatory.push(byMask.get(index));return {factors,index,modelIncluded,feasible,mandatory:modelIncluded&&feasible,reason:!feasible?'INFEASIBLE_COMBINATION':!modelIncluded?result.deferredInteractions.find(term=>term.factors.join(',')===factors.join(','))?.reason||'INTERACTION_NOT_IN_MODEL':null};});
  const forced=[...new Set(mandatory)],allRows=candidates.map(point=>mechanismDOERow(point.levels,terms));
  if(forced.length>pointBudget)return {...result,status:'MANDATORY_DIAGNOSTIC_POINTS_EXCEED_BUDGET',requiredMinPoints:forced.length,candidateCount:candidates.length};
  const selected=full?candidates.map((_,i)=>i):mechanismDOESelect(allRows,pointBudget,forced);
  if(!selected)return {...result,status:'MANDATORY_POINTS_PREVENT_ESTIMABLE_MODEL',candidateCount:candidates.length};
  const executionOrder=[...forced,...selected.filter(i=>!forced.includes(i))],designPoints=executionOrder.map(i=>candidates[i]),rank=mechanismDOERank(selected.map(i=>allRows[i]));
  const included=new Set(designPoints.map(point=>point.index));singletonPoints.forEach(point=>{point.included=included.has(point.index);point.reason=point.feasible?null:'INFEASIBLE_COMBINATION';});pairPoints.forEach(point=>point.included=included.has(point.index));
  const diagnosticCoverage={policy:'BASE_SINGLETONS_AND_PRIMARY_PAIRS_V1',includeSingletons,mandatoryPointIndices:forced.map(i=>candidates[i].index),singletonPoints,pairPoints,complete:singletonPoints.every(point=>point.included)&&pairPoints.every(point=>point.included&&point.modelIncluded)};
  const residualDf=designPoints.length-terms.length;
  return {...result,ready:rank===terms.length,status:rank===terms.length?'READY':'DESIGN_NOT_ESTIMABLE',type:full?'FULL_FACTORIAL_TWO_LEVEL_PACKAGES':'APPROXIMATE_D_OPTIMAL_PACKAGES',designPoints,candidateCount:candidates.length,diagnosticCoverage,baseIncluded:designPoints.some(p=>p.index===0),model:{terms,rank,parameterCount:terms.length,residualDf,estimable:rank===terms.length,aliases:[],minimumIndependentSeeds:3,lackOfFitTestAvailable:false,adequacyReserve:{requested:full?0:2,attainable:full?0:Math.min(2,pointBudget-mainCount),achieved:residualDf,met:full||residualDf>=2},warnings:residualDf===0?['SATURATED_DESIGN_NO_MODEL_ADEQUACY_DF']:!full&&residualDf<2?['MODEL_ADEQUACY_RESERVE_LIMITED_BY_MAIN_EFFECT_BUDGET']:[],criterion:full?'FULL_FEASIBLE_FACTORIAL':'APPROXIMATE_MAX_DETERMINANT_XTX',assumptions:['PREDECLARED_MAIN_AND_SELECTED_TWO_FACTOR_TERMS','NO_UNMODELED_HIGHER_ORDER_EFFECTS_ASSUMED_FOR_INTERPRETATION','PACKAGES_REMAIN_ATOMIC','INDEPENDENT_SEEDS_REQUIRED_FOR_INFERENCE']},interpretation:'The model and feasible candidate set define this design. Approximate D-optimality is not guaranteed global optimality. Repeated incidents and simulator ticks are not experimental replications; treatment vectors within each seed may be correlated. Residual degrees of freedom allow descriptive adequacy checks but do not establish a covariance-aware lack-of-fit test.'};
}

function mechanismDOEFit(rows,inverse,values){
  const offset=values[0],cross=rows[0].map((_,j)=>rows.reduce((sum,row,i)=>sum+row[j]*(values[i]-offset),0));
  const coefficients=inverse.map(row=>mechanismDOEDot(row,cross));coefficients[0]+=offset;return coefficients;
}
export function analyzeMechanismDesign(plan,observations,{metric='throughput',metrics,confidenceLevel=.95,alpha=1-confidenceLevel}={}){
  const result={complete:false,reason:null,primaryInference:'PER_SEED_MODEL_CONTRASTS',effects:[],metrics:{},inference:{available:false},pooledF:{available:false,reason:'CRN_COVARIANCE_NOT_ASSUMED_SPHERICAL'}};
  if(!Number.isFinite(confidenceLevel)||confidenceLevel<=0||confidenceLevel>=1||!Number.isFinite(alpha)||alpha<=0||alpha>=1||Math.abs(alpha+confidenceLevel-1)>1e-12)return {...result,reason:'INVALID_INFERENCE_SETTINGS'};
  const selectedMetrics=metrics||[metric];if(!Array.isArray(selectedMetrics)||!selectedMetrics.length||new Set(selectedMetrics).size!==selectedMetrics.length||selectedMetrics.some(m=>!['oee','throughput'].includes(m)))return {...result,reason:'INVALID_RESPONSE_METRICS'};
  if(!plan?.ready||!plan.model?.estimable||!Array.isArray(plan.designPoints)||!Array.isArray(observations))return {...result,reason:'ESTIMABLE_DESIGN_REQUIRED'};
  const factorCount=plan.factors?.length,terms=plan.model.terms;
  if(!Number.isInteger(factorCount)||factorCount<1||!Array.isArray(terms)||!terms.length||!plan.designPoints.length||new Set(plan.designPoints.map(p=>p.index)).size!==plan.designPoints.length||plan.designPoints.some(p=>!Array.isArray(p.levels)||p.levels.length!==factorCount||p.levels.some(v=>v!==-1&&v!==1))||terms.some(t=>!Array.isArray(t.factors)||t.factors.some(i=>!Number.isInteger(i)||i<0||i>=factorCount)))return {...result,reason:'INVALID_DESIGN_MATRIX'};
  const byIndex=new Map();for(const row of observations){if(byIndex.has(row?.index))return {...result,reason:'DUPLICATE_DESIGN_POINTS'};byIndex.set(row?.index,row);}
  const ordered=plan.designPoints.map(point=>byIndex.get(point.index));
  if(ordered.some(row=>!row||row.feasible===false))return {...result,reason:'INCOMPLETE_OR_INFEASIBLE_DESIGN'};
  const rows=plan.designPoints.map(point=>mechanismDOERow(point.levels,terms)),inverse=mechanismDOEInverse(mechanismDOEInformation(rows));
  if(!inverse)return {...result,reason:'DESIGN_NOT_ESTIMABLE'};
  const r=ordered[0].roundMetrics?.length||0,seedIds=(ordered[0].roundMetrics||[]).map(row=>row.seed),bySeed=ordered.map(row=>new Map((row.roundMetrics||[]).map(value=>[value.seed,value])));
  const matched=r>=3&&seedIds.every(Number.isFinite)&&new Set(seedIds).size===r&&ordered.every((row,i)=>row.roundMetrics?.length===r&&bySeed[i].size===r&&seedIds.every(seed=>bySeed[i].has(seed)));
  const hypotheses=[],effectRows=terms.slice(1).map(term=>({id:term.id,factors:term.factors.slice(),type:term.factors.length===1?'MAIN':'TWO_FACTOR_INTERACTION',statistics:{},contrast:'MODEL_ADJUSTED_CODED_EFFECT_2_BETA'}));
  let available=false;const responseReasons=[];
  for(const response of selectedMetrics){
    const usable=matched&&bySeed.every(values=>seedIds.every(seed=>Number.isFinite(values.get(seed)[response])));
    const inferenceReason=usable?null:matched?'MISSING_OR_NONFINITE_REPLICATION_METRICS':'MATCHED_REPLICATIONS_REQUIRED';if(inferenceReason)responseReasons.push(inferenceReason);
    const means=ordered.map((row,i)=>usable?seedIds.reduce((sum,seed)=>sum+bySeed[i].get(seed)[response]/r,0):row[response]);
    if(means.some(value=>!Number.isFinite(value)))return {...result,reason:'MISSING_OR_NONFINITE_METRICS'};
    const coefficients=usable?seedIds.map(seed=>mechanismDOEFit(rows,inverse,bySeed.map(values=>values.get(seed)[response]))):[mechanismDOEFit(rows,inverse,means)];
    const average=terms.map((_,j)=>coefficients.reduce((sum,row)=>sum+row[j]/coefficients.length,0));
    const residuals=means.map((value,i)=>value-mechanismDOEDot(rows[i],average));
    const responseEffects=effectRows.map((effect,j)=>{
      const contrasts=coefficients.map(row=>2*row[j+1]),summary=usable?scenarioMeanSummary(contrasts,{confidenceLevel}):null;
      const value=summary?.mean??2*average[j+1],t=summary?.inferenceAvailable?value/summary.standardError:null;
      const statistics={...(summary||{mean:value,n:coefficients.length,inferenceAvailable:false,reason:inferenceReason,lower:null,upper:null}),t,pValue:t===null?null:scenarioStudentTPValue(t,r-1),pAdjusted:null,significantAdjusted:null,confidenceIntervalScope:'MARGINAL_NOT_SIMULTANEOUS',method:'OLS_WITHIN_SEED_AND_T_ACROSS_SEED_CONTRASTS'};
      if(summary?.inferenceAvailable)available=true;
      effect[response]=value;effect.statistics[response]=statistics;
      if(effect.factors.length===2)effect.differenceInDifferences={...(effect.differenceInDifferences||{}),[response]:2*value};
      hypotheses.push(statistics);return {id:effect.id,factors:effect.factors,coefficient:average[j+1],effect:value,statistics};
    });
    result.metrics[response]={coefficients:average,seedCoefficients:usable?coefficients:undefined,effects:responseEffects,residualDf:rows.length-terms.length,descriptiveResidualRmse:Math.sqrt(residuals.reduce((sum,value)=>sum+value*value,0)/rows.length),meanResiduals:residuals,lackOfFit:{tested:false,reason:rows.length===terms.length?'SATURATED_DESIGN':'CRN_REQUIRES_COVARIANCE_AWARE_ADEQUACY_ANALYSIS'}};
  }
  const adjusted=scenarioHolmAdjust(hypotheses.map(row=>row.pValue));hypotheses.forEach((row,i)=>{row.pAdjusted=adjusted[i];row.significantAdjusted=adjusted[i]===null?null:adjusted[i]<alpha;});
  return {...result,complete:true,effects:effectRows,confidenceLevel,alpha,seedIds:matched?seedIds:[],replications:matched?r:0,model:plan.model,inference:{available,reason:available?null:responseReasons[0]||'NO_ESTIMABLE_CONTRAST_VARIANCE'},multiplicity:{method:'HOLM',familySize:hypotheses.length,metrics:selectedMetrics,intervals:'NOMINAL_MARGINAL_NOT_MULTIPLICITY_ADJUSTED'},interpretation:'OLS is fit independently within each matched seed; inference uses variation of model contrasts across independent seeds, preserving arbitrary within-seed CRN correlation. Effects are conditional on the declared model and feasible region, not unique marginal action contributions. Zero observed variance supplies descriptive effects only. No pooled-error ANOVA F or plant validation is claimed.'};
}
