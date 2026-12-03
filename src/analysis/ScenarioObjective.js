import {applyProductProfile,productPackSize,productUnitFactor,validateProductSetup} from '../simulation/ProductProfiles.js';
import {resolvePlannedStops} from '../simulation/PlantCalendarSchedule.js';
import {projectMachineDesign} from '../simulation/SimulationValidation.js';

export const SCENARIO_OBJECTIVE_POLICY='BASELINE_FIXED_IDEAL_OUTPUT_V1';
const objectivePositive=x=>Number.isFinite(x)&&x>0;
const objectiveNonnegative=x=>Number.isFinite(x)&&x>=0;
const objectiveClose=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-7*Math.max(1,Math.abs(a),Math.abs(b));
const objectiveMean=rows=>rows.reduce((sum,x)=>sum+x/rows.length,0);
const objectiveUnit=value=>{const unit=String(value||'units').toLowerCase();return ['bottle','bottles'].includes(unit)?'bottles':['case','cases'].includes(unit)?'cases':unit;};
const objectiveTime=value=>Math.round(value*1e6)/1e6;
const objectiveReferenceMachine=equipment=>equipment.find(e=>e.type==='PACEMAKER'||e.processData?.role==='PACEMAKER'||e.characteristics?.isPacemaker===true)||equipment.find(e=>e.type==='FILLER')||equipment.find(e=>e.type!=='CONVEYOR'&&e.processData?.role!=='CONVEYOR')||equipment[0];
const objectiveOperatingRate=e=>{const maximum=e.processData?.equipment?.maximumSpeedBpm;return e.type==='CONVEYOR'||e.processData?.role==='CONVEYOR'?e.nominalRatePerSecond:Math.min(e.nominalRatePerSecond,objectivePositive(maximum)?maximum/60:e.nominalRatePerSecond);};
function objectiveFormatSignature(unit,segments){return JSON.stringify({unit:objectiveUnit(unit),formats:segments.filter(s=>s.endSeconds>s.startSeconds+1e-8).map(s=>({id:s.productId,start:objectiveTime(s.startSeconds),end:objectiveTime(s.endSeconds),bottlesPerCase:s.bottlesPerCase}))});}

// This reference is computed from the UNCHANGED source and the exact trial run.
// The nominal ideal includes calendar stops, just like createLineEffectiveness.
// It never infers a denominator by dividing output by a possibly clipped OEE.
export function scenarioObjectiveReference(simulation,run=simulation?.dynamicConfig||{},{unitOfFlow}={}){
  const fail=reason=>({schema:'SCENARIO_OBJECTIVE_REFERENCE_V1',policy:SCENARIO_OBJECTIVE_POLICY,available:false,reason});
  const duration=run.durationSeconds;
  if(!objectivePositive(duration))return fail('INVALID_OBJECTIVE_HORIZON');
  if(run.effectiveRuntimeTargetSeconds!==undefined)return fail('VARIABLE_CALENDAR_RUNTIME_TARGET');
  if(run.engineId&&run.engineId!=='ST_CURRENT')return fail('UNSUPPORTED_OBJECTIVE_ENGINE');
  const equipment=projectMachineDesign(simulation?.equipment,run);
  if(!Array.isArray(equipment)||!equipment.length)return fail('MISSING_REFERENCE_EQUIPMENT');
  try{
    const products=validateProductSetup({case:{equipment},run});
    const initialId=run.initialFormatId??run.initialProductId;
    const reference=objectiveReferenceMachine(equipment);
    if(!reference)return fail('MISSING_REFERENCE_EQUIPMENT');
    let idealOutput,formatSignature,outputUnit;
    if(!products.length){
      outputUnit=objectiveUnit(unitOfFlow||simulation.unitOfFlow);
      idealOutput=objectiveOperatingRate(reference)*duration;
      formatSignature=objectiveFormatSignature(outputUnit,[]);
    }else{
      outputUnit='bottles';
      if(unitOfFlow&&objectiveUnit(unitOfFlow)!==outputUnit)return fail('OBJECTIVE_UNIT_MISMATCH');
      const requestedTick=run.tickSeconds;
      if(!objectivePositive(requestedTick))return fail('INVALID_OBJECTIVE_TICK');
      const ticks={PRECISE:1/120,BALANCED:1/60,FAST:1/20};
      const tick=run.machineResidenceEnabled?Math.min(requestedTick,ticks[run.numericalResolution||'PRECISE']??ticks.PRECISE):requestedTick;
      const physicalEnd=Math.ceil((duration-1e-8)/tick)*tick;
      const calendar=resolvePlannedStops({...run,tickSeconds:tick}),segments=[];
      let active=initialId,start=0;
      for(const event of calendar.events){
        const target=event.targetFormatId??event.targetProductId;
        if(!target||target===active||event.endSeconds>=physicalEnd-1e-8)continue;
        const product=run.productCatalog.find(p=>p.id===active);
        segments.push({productId:active,startSeconds:start,endSeconds:event.endSeconds,bottlesPerCase:productPackSize(product)});
        active=target;start=event.endSeconds;
      }
      const product=run.productCatalog.find(p=>p.id===active);
      segments.push({productId:active,startSeconds:start,endSeconds:physicalEnd,bottlesPerCase:productPackSize(product)});
      idealOutput=segments.reduce((sum,segment)=>{
        const product=run.productCatalog.find(p=>p.id===segment.productId);
        const projected=applyProductProfile(equipment,product),machine=objectiveReferenceMachine(projected);
        return sum+objectiveOperatingRate(machine)*productUnitFactor(machine,product)*(segment.endSeconds-segment.startSeconds);
      },0);
      formatSignature=objectiveFormatSignature(outputUnit,segments);
    }
    if(!objectivePositive(idealOutput))return fail('MISSING_BASELINE_IDEAL_OUTPUT');
    return {schema:'SCENARIO_OBJECTIVE_REFERENCE_V1',policy:SCENARIO_OBJECTIVE_POLICY,available:true,reason:null,durationSeconds:duration,unitOfFlow:outputUnit,referenceId:reference.id,idealOutput,formatSignature,
      primaryResponse:'GOOD_OUTPUT_PER_MINUTE',interpretation:'Comparable effectiveness uses the unchanged source ideal for this calendar horizon and format schedule. Values above 100% are possible after capacity changes; candidate design OEE remains separate.'};
  }catch(error){return {...fail('INVALID_OBJECTIVE_CONFIGURATION'),detail:error.message};}
}

function objectiveResultFormat(result,duration,unit){
  if(!result?.products)return objectiveFormatSignature(unit,[]);
  if(!Array.isArray(result.products.timeline)||!Array.isArray(result.products.rows))return null;
  const products=new Map(result.products.rows.map(p=>[p.productId,p]));
  // Duration counters accumulate floating ticks; format boundaries follow the
  // integer tick clock. Do not turn microsecond accumulation drift into a new mix.
  const tick=result.numerics?.effectiveTickSeconds;
  const physicalEnd=objectivePositive(tick)?Math.ceil((duration-1e-8)/tick)*tick:duration;
  return objectiveFormatSignature(unit,result.products.timeline.map((segment,index,array)=>({productId:segment.productId,startSeconds:segment.startSeconds,endSeconds:segment.endSeconds??array[index+1]?.startSeconds??physicalEnd,bottlesPerCase:products.get(segment.productId)?.bottlesPerCase})));
}
function objectiveSummaryIdeal(summary,duration){
  if(objectivePositive(summary?.idealBottleOutput))return summary.idealBottleOutput;
  if(objectivePositive(summary?.lineRateImpactDenominatorOutput))return summary.lineRateImpactDenominatorOutput;
  return objectivePositive(summary?.lineOeePacemakerRatePerSecond)?summary.lineOeePacemakerRatePerSecond*duration:null;
}

// Read independent rows, never the representative replay, for all averages.
export function extractScenarioObjectiveMetrics(result){
  const duration=result?.durationSeconds,unit=result?.unitOfFlow||'units';
  const rows=result?.batch?.rows?.length?result.batch.rows:result?.summary?[result]:[];
  const roundMetrics=rows.map(row=>{
    const seconds=row.durationSeconds??duration,summary=row.summary||{};
    return {seed:row.seed,durationSeconds:seconds,outputCount:summary.outputCount,oee:summary.lineOeePercent,designOee:summary.lineOeePercent,idealOutput:objectiveSummaryIdeal(summary,seconds),throughput:summary.outputCount/seconds*60,formatSignature:objectiveResultFormat(row,seconds,unit)};
  });
  const mean=key=>roundMetrics.length&&roundMetrics.every(r=>Number.isFinite(r[key]))?objectiveMean(roundMetrics.map(r=>r[key])):null;
  const signatures=new Set(roundMetrics.map(r=>r.formatSignature));
  return {overflowEvidenceVersion:2,objectiveEvidenceVersion:1,durationSeconds:duration,unitOfFlow:unit,overflowUnits:result?.batch?.statistics?.totalOverflowUnits?.mean??result?.summary?.totalOverflowUnits??null,
    roundMetrics,outputCount:mean('outputCount'),idealOutput:mean('idealOutput'),oee:mean('oee'),designOee:mean('designOee'),throughput:mean('throughput'),formatSignature:signatures.size===1?roundMetrics[0]?.formatSignature:null};
}

function objectiveMetricReference(baseline){
  if(baseline?.schema==='SCENARIO_OBJECTIVE_REFERENCE_V1')return baseline;
  if(!baseline)return {available:false,reason:'MISSING_OBJECTIVE_REFERENCE'};
  const rows=baseline.roundMetrics||[];
  if(!objectivePositive(baseline.durationSeconds)||rows.some(row=>!objectiveClose(row.durationSeconds,baseline.durationSeconds)))return {available:false,reason:'OBJECTIVE_BASELINE_HORIZON_MISMATCH'};
  const ideals=rows.length?rows.map(r=>r.idealOutput):[baseline.idealOutput];
  if(!ideals.length||!ideals.every(objectivePositive))return {available:false,reason:'MISSING_BASELINE_IDEAL_OUTPUT'};
  if(!ideals.every(value=>objectiveClose(value,ideals[0])))return {available:false,reason:'INCONSISTENT_BASELINE_IDEALS'};
  const formatSignature=baseline.formatSignature??(rows.length&&rows.every(r=>r.formatSignature===rows[0].formatSignature)?rows[0].formatSignature:null);
  return {schema:'SCENARIO_OBJECTIVE_REFERENCE_V1',policy:SCENARIO_OBJECTIVE_POLICY,available:true,durationSeconds:baseline.durationSeconds,unitOfFlow:baseline.unitOfFlow,idealOutput:objectiveMean(ideals),formatSignature};
}
function objectiveOutput(metric,duration){
  const count=metric.outputCount,throughput=metric.throughput;
  if(objectiveNonnegative(count))return !objectiveNonnegative(throughput)||objectiveClose(count/duration*60,throughput)?count:null;
  return objectiveNonnegative(throughput)?throughput*duration/60:null;
}

// This changes only comparison/reporting metrics, never simulation inputs.
// Consumers must reject approval when objectiveNormalization.available is false.
export function normalizeScenarioObjective(candidate,baseline,{reference}={}){
  const fixed=reference||objectiveMetricReference(baseline);
  const failure=reason=>({...candidate,objectiveNormalization:{policy:SCENARIO_OBJECTIVE_POLICY,available:false,reason,primaryResponse:'GOOD_OUTPUT_PER_MINUTE'}});
  if(!candidate)return failure('MISSING_CANDIDATE_METRICS');
  if(!fixed?.available)return failure(fixed?.reason||'MISSING_OBJECTIVE_REFERENCE');
  if(!objectivePositive(fixed.idealOutput))return failure('MISSING_BASELINE_IDEAL_OUTPUT');
  if(!objectiveClose(candidate.durationSeconds,fixed.durationSeconds))return failure('OBJECTIVE_HORIZON_MISMATCH');
  if(objectiveUnit(candidate.unitOfFlow)!==objectiveUnit(fixed.unitOfFlow))return failure('OBJECTIVE_UNIT_MISMATCH');
  if(!fixed.formatSignature||!candidate.formatSignature||fixed.formatSignature!==candidate.formatSignature)return failure('OBJECTIVE_FORMAT_MISMATCH');
  const sourceRows=candidate.roundMetrics||[],rows=[];
  if(sourceRows.length&&new Set(sourceRows.map(r=>r.seed)).size!==sourceRows.length)return failure('DUPLICATE_OBJECTIVE_SEEDS');
  for(const row of sourceRows){
    if(!Number.isInteger(row.seed)||!objectiveClose(row.durationSeconds,fixed.durationSeconds))return failure('OBJECTIVE_REPLICATION_MISMATCH');
    if(row.formatSignature&&row.formatSignature!==fixed.formatSignature)return failure('OBJECTIVE_FORMAT_MISMATCH');
    const output=objectiveOutput(row,row.durationSeconds);if(output===null)return failure('INVALID_OBJECTIVE_OUTPUT');
    rows.push({...row,designOee:row.designOee??row.oee,designIdealOutput:row.designIdealOutput??row.idealOutput,idealOutput:fixed.idealOutput,outputCount:output,oee:100*output/fixed.idealOutput,throughput:output/row.durationSeconds*60});
  }
  const output=rows.length?objectiveMean(rows.map(r=>r.outputCount)):objectiveOutput(candidate,candidate.durationSeconds);
  if(output===null)return failure('INVALID_OBJECTIVE_OUTPUT');
  const designOee=rows.length?(rows.every(r=>Number.isFinite(r.designOee))?objectiveMean(rows.map(r=>r.designOee)):null):candidate.designOee??candidate.oee??null;
  return {...candidate,outputCount:output,designOee,designIdealOutput:candidate.designIdealOutput??candidate.idealOutput,idealOutput:fixed.idealOutput,oee:rows.length?objectiveMean(rows.map(r=>r.oee)):100*output/fixed.idealOutput,throughput:rows.length?objectiveMean(rows.map(r=>r.throughput)):output/candidate.durationSeconds*60,...(sourceRows.length?{roundMetrics:rows}:{}),
    oeeBasis:'BASELINE_FIXED_REFERENCE',objectiveNormalization:{policy:SCENARIO_OBJECTIVE_POLICY,available:true,reason:null,primaryResponse:'GOOD_OUTPUT_PER_MINUTE',referenceId:fixed.referenceId||null,idealOutput:fixed.idealOutput,formatSignature:fixed.formatSignature,replications:rows.length,interpretation:'This normalization establishes a comparable denominator only. It does not establish statistical improvement or independent replication coverage.'}};
}
