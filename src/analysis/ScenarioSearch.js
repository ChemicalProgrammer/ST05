import {scenarioPairedSummary,planScenarioReplications} from './ScenarioStatistics.js';
import {resolvePlannedStops} from '../simulation/PlantCalendarSchedule.js';
import {scenarioSourceReadiness} from './ScenarioReadiness.js';
import {canonicalSimulationInputSignature} from '../simulation/SimulationProvenance.js';
import {equipmentWithRecordedInactiveReliability,equipmentReliabilityAssessment,applyScenarioChanges,scenarioPlantValue,SCENARIO_FIELDS} from './ScenarioPlanner.js';
import {applyProductProfile} from '../simulation/ProductProfiles.js';
import {resolveAccumulationZoneDefinition} from '../simulation/FormatGeometryAdapter.js';
import {projectMachineDesign} from '../simulation/SimulationValidation.js';
import {extractScenarioObjectiveMetrics,scenarioObjectiveReference,normalizeScenarioObjective} from './ScenarioObjective.js';

export const SCENARIO_SEARCH_PROFILES = Object.freeze({
  LIGHT: {explorationSeconds:300,confirmationSeconds:1800,maxCandidates:48,maxSearchMs:120000,maxWithoutImprovement:16,maxFactors:0,passes:1,finalists:4,fullHorizonFinalists:2},
  MEDIUM: {explorationSeconds:600,confirmationSeconds:1800,maxCandidates:128,maxSearchMs:300000,maxWithoutImprovement:32,maxFactors:3,passes:2,finalists:6,fullHorizonFinalists:2},
  HIGH: {explorationSeconds:900,confirmationSeconds:1800,maxCandidates:256,maxSearchMs:600000,maxWithoutImprovement:48,maxFactors:4,passes:3,finalists:6,fullHorizonFinalists:3}
});
const PHYSICAL_SCENARIO_FIDELITIES = new Set(['PHYSICAL_FAST_V1','PHYSICAL_BALANCED_V1','PHYSICAL_PRECISE_V1']);

export function scenarioSearchSettings(raw) {
  // Basic owns its experiment settings. Hidden Standard/Advance preferences
  // must not silently turn an automatic search into an exhaustive one.
  if(raw?.automaticBasic===true){
    const settings={speedProfile:'FAST',automaticBasic:true};
    if(['FAST','BALANCED','PRECISE'].includes(raw.numericalResolution))settings.numericalResolution=raw.numericalResolution;
    return settings;
  }
  return {speedProfile:['FAST','BALANCED','THOROUGH'].includes(raw?.speedProfile)?raw.speedProfile:'BALANCED'};
}
export function scenarioSearchSettingsSignature(raw) {
  const settings=scenarioSearchSettings(raw);
  return JSON.stringify([settings.automaticBasic?'SCENARIO_SEARCH_MECHANISM_EXPOSURE_V7':'SCENARIO_SEARCH_SPEED_V1',settings]);
}
export const SCENARIO_RESOLUTION_BUDGETS=Object.freeze({
  FAST:{maxCandidates:24,explorationSeconds:300,maxExplorationMs:120000,neighborPasses:1,optionalFinalists:1,refinementReserve:8,continuousFactors:1},
  BALANCED:{maxCandidates:48,explorationSeconds:900,maxExplorationMs:300000,neighborPasses:1,optionalFinalists:2,refinementReserve:14,continuousFactors:2},
  PRECISE:{maxCandidates:96,explorationSeconds:1800,maxExplorationMs:600000,neighborPasses:2,optionalFinalists:3,refinementReserve:22,continuousFactors:3}
});

// Exposure planning is a diagnostic allocation, not a power calculation. MTBF
// runs on productive time, so an observed calendar event rate is preferable to
// treating its numeric value as elapsed calendar minutes.
export function recommendedMechanismExposure(simulation,{phase='SCREENING',priorityEquipmentIds,rounds=3,resolution='FAST'}={}){
  const run=simulation?.dynamicConfig||simulation?.run||{},equipment=simulation?.equipment||[],sourceSeconds=Number(run.durationSeconds)>0?Number(run.durationSeconds):3600;
  const mode=['SCREENING','PILOT','CONFIRMATION'].includes(phase)?phase:'SCREENING',precision=Object.hasOwn(SCENARIO_RESOLUTION_BUDGETS,resolution)?resolution:'FAST';
  const index=['FAST','BALANCED','PRECISE'].indexOf(precision),targets=Array.isArray(priorityEquipmentIds)?new Set(priorityEquipmentIds):null;
  const categories=run.reliabilityCategories||{},statistics=simulation?.results?.batch?.equipmentStatistics||{},metrics=simulation?.results?.equipmentMetrics||{};
  const scheduled=run.eventsEnabled!==false&&((run.commands||[]).length||resolvePlannedStops({...run,tickSeconds:run.tickSeconds??.25}).events.length);
  const targetCycles=mode==='SCREENING'?[1,2,3][index]:[2,3,4][index],profiles=[];
  const baseFloor=mode==='SCREENING'?SCENARIO_RESOLUTION_BUDGETS[precision].explorationSeconds:3600;
  const capSeconds=mode==='SCREENING'?[7200,14400,28800][index]:[14400,28800,43200][index];
  if(run.reliabilityEnabled!==false)for(const e of equipment){
    if(e.type==='CONVEYOR'||e.processData?.role==='CONVEYOR'||e.processData?.productApplies===false||targets&&!targets.has(e.id))continue;
    const split=e.processData?.equipment?.stopInputs,hasSplit=split&&['minor','major'].some(k=>split[k]);
    const inputs=hasSplit?['minor','major'].filter(k=>categories[k]!==false).map(kind=>({kind,p:split[kind]})):categories.general!==false?[{kind:'general',p:e.noiseProfile?.reliability}]:[];
    for(const {kind,p} of inputs){
      if(!(Number.isFinite(p?.mtbfMinutes)&&p.mtbfMinutes>0&&Number.isFinite(p?.mttrMinutes)&&p.mttrMinutes>0))continue;
      const field=kind==='general'?'failureCount':kind+'FailureCount',secondsField=kind==='general'?'failureSeconds':kind+'FailureSeconds';
      const count=statistics[e.id]?.[field]?.mean??metrics[e.id]?.[field],failureSeconds=statistics[e.id]?.[secondsField]?.mean??metrics[e.id]?.[secondsField];
      const modeledUnavailability=p.mttrMinutes/(p.mtbfMinutes+p.mttrMinutes),observedFraction=Number.isFinite(failureSeconds)?failureSeconds/sourceSeconds:null;
      // Explicit priorities retain a sparse but important mechanism. Without a
      // mechanism plan, omit negligible modes that would lengthen every search.
      if(!targets&&modeledUnavailability<.02&&!(observedFraction>=.01))continue;
      const observed=Number.isFinite(count)&&count>0,calendarCycleSeconds=observed?sourceSeconds/count:60*(p.mtbfMinutes+p.mttrMinutes);
      profiles.push({equipmentId:e.id,stopClass:kind.toUpperCase(),mtbfMinutes:p.mtbfMinutes,mttrMinutes:p.mttrMinutes,
        calendarCycleSeconds,eventRateBasis:observed?'OBSERVED_BASE_CALENDAR_COUNT':'MODELED_RENEWAL_APPROXIMATION',
        requestedSeconds:Math.max(3*p.mttrMinutes*60,targetCycles*calendarCycleSeconds)});
    }
  }
  const requestedSeconds=profiles.length?Math.ceil(Math.max(baseFloor,...profiles.map(p=>p.requestedSeconds))/300)*300:baseFloor;
  const full=mode==='CONFIRMATION'||scheduled,selectedSeconds=full?sourceSeconds:Math.min(sourceSeconds,capSeconds,requestedSeconds);
  const exposureLimited=profiles.some(p=>p.requestedSeconds>selectedSeconds+1e-6);
  const enriched=profiles.map(p=>({...p,expectedCalendarEpisodesPerReplication:selectedSeconds/p.calendarCycleSeconds,expectedCalendarEpisodesAcrossDesignReplications:selectedSeconds/p.calendarCycleSeconds*Math.max(1,rounds),exposureTargetMet:p.requestedSeconds<=selectedSeconds+1e-6}));
  return {policy:'MECHANISM_EXPOSURE_V1',phase:mode,resolution:precision,sourceSeconds,requestedSeconds,seconds:selectedSeconds,capSeconds:full?sourceSeconds:Math.min(sourceSeconds,capSeconds),
    observedMechanisms:enriched,priorityEquipmentIds:targets?[...targets]:null,targetCyclesPerReplication:targetCycles,replications:Math.max(1,rounds),exposureLimited,
    status:scheduled?'SCHEDULED_FULL_HORIZON':mode==='CONFIRMATION'?'ORIGINAL_HORIZON':exposureLimited?'EXPOSURE_TARGET_LIMITED':profiles.length?'MECHANISM_AWARE_WINDOW':'NO_MATERIAL_FAILURE_MODE',
    initialStatePolicy:'PRESERVE_SOURCE_STARTUP_AND_INVENTORY',warmupApplied:false,fullHorizonRequiredForApproval:true,
    interpretation:'Calendar event counts, when available, approximate exposure to observed mechanisms. Otherwise MTBF plus MTTR is only a renewal approximation: productive-time failure clocks, blocking and interactions can reduce actual event frequency. This allocation neither establishes statistical power nor guarantees enough failures. Short windows cannot approve a full-horizon improvement; retain source startup and confirm finalists on the original horizon.'};
}

function mechanismBoundedCandidates(budget,baseSeconds,selectedSeconds,requiredDesignPoints=16){
  const floor=Math.min(budget.maxCandidates,Math.max(8,Number.isInteger(requiredDesignPoints)?requiredDesignPoints:16));
  return Math.min(budget.maxCandidates,Math.max(floor,Math.floor(budget.maxCandidates*Math.min(1,baseSeconds/Math.max(1,selectedSeconds)))));
}

// A display/planning descriptor only. Source readiness, pilot-based replication
// allocation and collisions are resolved by scenarioFullHorizonConfirmationPlan
// immediately before the real final experiment, never by replaying this object.
function provisionalScenarioFullRun(run){
  const numericalResolution=['FAST','BALANCED','PRECISE'].includes(run.numericalResolution)?run.numericalResolution:'PRECISE';
  return {...run,durationMode:'FIXED',seed:((Number.isInteger(run.seed)?run.seed:1)+2000003)%2147483647,rounds:null,numericalResolution,
    scenarioFidelity:'PHYSICAL_'+numericalResolution+'_V1',scenarioControlEvidenceVersion:1,comparisonBasis:'FULL_ORIGINAL_CALENDAR_NEW_SEEDS',
    provisional:true,requiresFullConfirmationPlan:true,roundsPendingPilot:true,seedCollisionCheckPending:true};
}

// Bounded search windows retain the original calendar whenever it contains
// scheduled events. Rare, material failure modes extend confirmation exposure.
export function combinedScenarioSearchPlan(run,equipment=[],resolution='FAST',context={}){
  const numericalResolution=Object.hasOwn(SCENARIO_RESOLUTION_BUDGETS,resolution)?resolution:'FAST';
  const budget=SCENARIO_RESOLUTION_BUDGETS[numericalResolution];
  const profile=scenarioSearchProfile('MEDIUM',{automaticBasic:true,numericalResolution},{...context,run,equipment});
  const horizon=basicScenarioConfirmationHorizon(run,equipment,context),sourceSeconds=Number(run.durationSeconds)||3600;
  const scheduled=horizon.reason==='SCHEDULED_CONDITIONS';
  const clean={...run,durationMode:'FIXED',scenarioControlEvidenceVersion:1};
  for(const key of ['shiftSeconds','shiftHours','shiftCount','effectiveRuntimeTargetSeconds'])delete clean[key];
  const exposure=recommendedMechanismExposure({dynamicConfig:run,equipment,results:context.results},{phase:'PILOT',priorityEquipmentIds:context.priorityEquipmentIds,resolution:numericalResolution});
  const pilotSeconds=scheduled?sourceSeconds:Math.min(sourceSeconds,Math.max(horizon.seconds,exposure.seconds));
  return {policy:'BOUNDED_MECHANISM_SEARCH_V2',...budget,maxCandidates:profile.maxCandidates,numericalResolution,maxFinalists:4,confirmationHorizon:horizon,
    mechanismExposure:{screening:profile.mechanismExposure,pilot:exposure},requiredDesignPoints:context.requiredDesignPoints??16,
    experimentalBudgetLimited:Number.isInteger(context.requiredDesignPoints)&&context.requiredDesignPoints>profile.maxCandidates,
    fullHorizonRequiredForApproval:true,
    explorationRun:{...clean,durationSeconds:scheduled?sourceSeconds:Math.min(sourceSeconds,profile.explorationSeconds),rounds:3,numericalResolution,scenarioFidelity:'PHYSICAL_'+numericalResolution+'_V1'},
    pilotRun:{...clean,durationSeconds:pilotSeconds,rounds:3,seed:(Number(run.seed)+500009)%2147483647,numericalResolution,scenarioFidelity:'PHYSICAL_'+numericalResolution+'_V1'},
    confirmationRun:{...clean,durationSeconds:pilotSeconds,seed:(Number(run.seed)+1000003)%2147483647,numericalResolution:'PRECISE',scenarioFidelity:'PHYSICAL_PRECISE_V1'},
    finalConfirmationRun:provisionalScenarioFullRun({...run,durationSeconds:sourceSeconds})};
}

export function scenarioSearchProfile(level,settings,context) {
  const profile=SCENARIO_SEARCH_PROFILES[level]||SCENARIO_SEARCH_PROFILES.MEDIUM;
  // Execution budgets are independent of factor depth and statistical acceptance.
  // Balanced deliberately preserves the existing search, including its adaptive budget.
  let selected;switch(scenarioSearchSettings(settings).speedProfile){
    case 'FAST':selected={...profile,explorationSeconds:Math.min(300,profile.explorationSeconds),confirmationSeconds:900,maxCandidates:Math.min(48,profile.maxCandidates),passes:1,fullHorizonFinalists:1,hardCandidateLimit:true};break;
    case 'THOROUGH':selected={...profile,explorationSeconds:Math.min(1800,profile.explorationSeconds*2),confirmationSeconds:3600,maxCandidates:profile.maxCandidates*2,passes:profile.passes+1,fullHorizonFinalists:Math.min(4,profile.fullHorizonFinalists+1)};break;
    default:selected=profile;
  }
  if(settings?.automaticBasic===true){const budget=SCENARIO_RESOLUTION_BUDGETS[settings.numericalResolution]||SCENARIO_RESOLUTION_BUDGETS.FAST;selected={...selected,...budget,confirmationSeconds:1800,maxWithoutImprovement:budget.maxCandidates,passes:budget.neighborPasses,maxFactors:3,finalists:3,fullHorizonFinalists:2,hardCandidateLimit:true,automaticBasic:true,basicTimeLimitMs:budget.maxExplorationMs};}
  const run=context?.run,equipment=context?.equipment;
  if(selected.automaticBasic&&run&&Array.isArray(equipment)){
    const mechanismExposure=recommendedMechanismExposure({dynamicConfig:run,equipment,results:context.results},{priorityEquipmentIds:context.priorityEquipmentIds,resolution:settings.numericalResolution||'FAST'});
    const maxCandidates=mechanismBoundedCandidates(selected,selected.explorationSeconds,mechanismExposure.seconds,context.requiredDesignPoints);
    return {...selected,explorationSeconds:mechanismExposure.seconds,maxCandidates,mechanismExposure,horizonBasis:'PRIORITIZED_MECHANISM_EXPOSURE',
      experimentalBudgetLimited:Number.isInteger(context.requiredDesignPoints)&&context.requiredDesignPoints>maxCandidates};
  }
  if(!run||run.reliabilityEnabled===false||!Array.isArray(equipment))return selected;
  const categories=run.reliabilityCategories||{};
  const mtbf=equipment.filter(e=>e.type!=='CONVEYOR').flatMap(e=>{
    const split=e.processData?.equipment?.stopInputs;
    if(split&&['minor','major'].some(k=>split[k]))return ['minor','major'].filter(k=>categories[k]!==false&&split[k]?.mttrMinutes>0).map(k=>split[k]?.mtbfMinutes);
    return categories.general!==false&&e.noiseProfile?.reliability?.mttrMinutes>0?[e.noiseProfile.reliability.mtbfMinutes]:[];
  }).filter(v=>Number.isFinite(v)&&v>0).sort((a,b)=>a-b);
  if(!mtbf.length)return selected;
  const median=mtbf.length%2?mtbf[(mtbf.length-1)/2]:(mtbf[mtbf.length/2-1]+mtbf[mtbf.length/2])/2;
  const full=Number(run.durationSeconds);
  if(!(full>selected.explorationSeconds))return selected;
  const floor=selected.automaticBasic?Math.min(900,Math.max(300,Math.ceil(2*median*60/300)*300)):Math.min(1800,Math.max(900,Math.ceil(2*median*60/300)*300));
  const exploration=Math.min(full,Math.max(selected.explorationSeconds,floor));
  const confirmation=Math.min(full,Math.max(selected.confirmationSeconds,Math.min(selected.automaticBasic?1800:3600,2*exploration)));
  return {...selected,explorationSeconds:exploration,confirmationSeconds:confirmation,
    fullHorizonFinalists:selected.automaticBasic?1:Math.max(2,selected.fullHorizonFinalists),
    horizonBasis:'RELIABILITY_AWARE_SCREENING',medianMtbfMinutes:median};
}

// Basic alone uses a matched, versioned low-fidelity engine. Unsupported
// topology or calendar mechanisms use the physical engine for the entire phase.
export function scenarioScreeningEligibility(run,equipment=[]){
  if(run?.engineId&&run.engineId!=='ST_CURRENT')return {supported:false,reason:'ENGINE'};
  if(run?.eventsEnabled!==false&&((run?.commands||[]).length||resolvePlannedStops({...run,tickSeconds:run?.tickSeconds??.25}).events.length))return {supported:false,reason:'SCHEDULED_CONDITIONS'};
  const belt=e=>e.type==='CONVEYOR'||e.processData?.role==='CONVEYOR';
  if(!equipment.length||belt(equipment[0])||belt(equipment.at(-1))||equipment.some((e,i)=>belt(e)&&i>0&&belt(equipment[i-1])))return {supported:false,reason:'TOPOLOGY'};
  if(equipment.some(e=>e.initialMode&&e.initialMode!=='AUTO'||e.processData?.productApplies===false||e.processData?.equipment?.macroStopScrapBottles>0||e.processData?.accumulation?.speedMode==='DYNAMIC'||run?.dynamicLineBalancingEnabled===true&&e.processData?.dynamicLineBalancing?.enabled===true))return {supported:false,reason:'COMPLEX_PHYSICAL_CONTROL'};
  const product=run?.productCatalog?.find(p=>p.id===(run.initialFormatId??run.initialProductId));
  if(product&&equipment.some(e=>product.equipment?.[e.id]?.applies===false))return {supported:false,reason:'PRODUCT_BYPASS'};
  return {supported:true,reason:null};
}
export function basicScenarioConfirmationHorizon(run,equipment=[],context={}){
  const configured=Number(run?.durationSeconds)>0?Number(run.durationSeconds):1800;
  const scheduled=run?.eventsEnabled!==false&&((run?.commands||[]).length||resolvePlannedStops({...run,tickSeconds:run?.tickSeconds??.25}).events.length);
  if(scheduled)return {seconds:configured,configuredSeconds:configured,reason:'SCHEDULED_CONDITIONS'};
  let seconds=Math.min(configured,3600),reason=seconds<3600?'SHORT_SOURCE_HORIZON':'ONE_HOUR';
  if(run?.reliabilityEnabled!==false){
    const categories=run?.reliabilityCategories||{};
    for(const e of equipment){
      if(e.type==='CONVEYOR'||e.processData?.role==='CONVEYOR')continue;
      if(Array.isArray(context.priorityEquipmentIds)&&!context.priorityEquipmentIds.includes(e.id))continue;
      const split=e.processData?.equipment?.stopInputs,r=e.noiseProfile?.reliability;
      const profiles=split?['minor','major'].filter(k=>categories[k]!==false).map(k=>split[k]):categories.general!==false?[r]:[];
      // Extend only for a material modeled downtime mechanism. A long MTBF
      // with negligible downtime should not force every category to a full day.
      for(const p of profiles)if(p?.mtbfMinutes>60&&p.mttrMinutes>0&&p.mttrMinutes/(p.mtbfMinutes+p.mttrMinutes)>=.02){
        const extended=Math.min(configured,Math.ceil(p.mtbfMinutes/60)*3600);
        if(extended>seconds){seconds=extended;reason='MATERIAL_RARE_FAILURE';}
      }
    }
  }
  return {seconds,configuredSeconds:configured,reason};
}

// A package is one intervention: every coupled field is either installed or
// absent. Binary factors never interpolate a supplier target, split a machine
// replacement or install a buffer without its corresponding sensor geometry.
export function designScenarioPackages(packages) {
  if(!Array.isArray(packages)||packages.length<1||packages.length>4)throw Error('DOE_SELECT_ONE_TO_FOUR_FACTORS');
  const ids=new Set(),fields=new Set();
  const factors=packages.map((item,index)=>{
    const packageId=String(item?.packageId||item?.id||'package-'+(index+1));
    if(ids.has(packageId)||!Array.isArray(item?.changes)||!item.changes.length)throw Error('DOE_INVALID_PACKAGE');
    ids.add(packageId);
    const packageChanges=item.changes.map(change=>{
      if(!change?.equipmentId||typeof change.path!=='string'||!(change.before===null||Number.isFinite(change.before))||!Number.isFinite(change.after)||change.before===change.after)throw Error('DOE_INVALID_PACKAGE');
      const key=change.equipmentId+':'+change.path;
      if(fields.has(key))throw Error('DOE_CONFLICTING_PACKAGES');
      fields.add(key);return JSON.parse(JSON.stringify(change));
    });
    if(packageChanges.some(change=>Array.isArray(change.packagePaths)&&change.packagePaths.some(path=>!packageChanges.some(companion=>companion.equipmentId===change.equipmentId&&companion.path===path))))throw Error('DOE_INCOMPLETE_PACKAGE');
    return {equipmentId:packageChanges[0].equipmentId,path:'scenarioPackage.'+packageId,before:0,low:0,high:1,unit:'package',packageId,label:item.label||item.name||packageId,packageChanges};
  });
  // One investment scope may include its Zero flow controls. Cross-investment
  // portfolios are assembled separately by the combined search.
  const tiers=new Set(factors.flatMap(f=>f.packageChanges.map(c=>c.originTier)));
  if(tiers.has('MEDIUM')&&tiers.has('HIGH'))throw Error('SCENARIO_CATEGORY_MISMATCH');
  return {type:'FULL_FACTORIAL_TWO_LEVEL',policy:'ATOMIC_INTERVENTION_PACKAGES_V1',factors,
    designPoints:Array.from({length:2**factors.length},(_,index)=>({index,levels:factors.map((_,i)=>(index>>i)&1?1:-1),changes:factors.flatMap((factor,i)=>(index>>i)&1?JSON.parse(JSON.stringify(factor.packageChanges)):[])})),
    interpretation:'Each factor toggles a complete intervention package. Effects belong to the package and do not identify separate effects of its coupled parameters.'};
}

// Diagnosis provides priorities; this step only allocates the bounded search.
// There is no second simulation-based screening before the small factorial.
export function planBasicScenarioSearch(targets,{tier='ZERO',maxFactors=3,screeningLimit=0}={}) {
  if(!['ZERO','MEDIUM','HIGH'].includes(tier)||!Number.isInteger(maxFactors)||maxFactors<1||maxFactors>(tier==='ZERO'?4:3))throw Error('SCENARIO_INVALID_BASIC_FACTOR_LIMIT');
  const key=change=>change.equipmentId+':'+change.path;
  const source=(Array.isArray(targets)?targets:[]).filter(item=>item?.change?.equipmentId&&typeof item.change.path==='string'&&(item.change.before===null||Number.isFinite(item.change.before))&&Number.isFinite(item.change.after)&&item.change.before!==item.change.after&&(!item.change.originTier||item.change.originTier===tier));
  const ordered=source.slice().sort((a,b)=>(Number(b.priority)||0)-(Number(a.priority)||0)||key(a.change).localeCompare(key(b.change))||String(a.change.packageId||'').localeCompare(String(b.change.packageId||'')));
  const groups=new Map();
  function mechanism(change){return change.path.startsWith('noiseProfile.reliability.')?'RELIABILITY':/conveyorSpeed|nominalRate/.test(change.path)?'SPEED':/lactMm/.test(change.path)?'ACCUMULATION':/Sensor|sensor|TimeDelay|lpPrimeMm/.test(change.path)?'SENSOR':change.path;}
  for(const item of ordered){
    const change=item.change;
    const packageId=String(change.packageId||change.targetId||item.packageId||(tier==='ZERO'?(mechanism(change)==='RELIABILITY'?'RELIABILITY:'+change.equipmentId:key(change)):tier+':'+change.equipmentId));
    let group=groups.get(packageId);
    if(!group){group={packageId,label:item.label||change.packageLabel||packageId,changes:[],priority:Number(item.priority)||0,mechanism:tier==='MEDIUM'?'ACCUMULATION':tier==='HIGH'?'REPLACEMENT':mechanism(change),equipmentId:change.equipmentId};groups.set(packageId,group);}
    if(!group.changes.some(c=>key(c)===key(change)))group.changes.push(JSON.parse(JSON.stringify(change)));
  }
  const ranked=[...groups.values()].sort((a,b)=>b.priority-a.priority||a.packageId.localeCompare(b.packageId)),packages=[],usedFields=new Set();
  function add(group){if(!group||packages.includes(group)||packages.length>=maxFactors||group.changes.some(c=>usedFields.has(key(c))))return false;packages.push(group);group.changes.forEach(c=>usedFields.add(key(c)));return true;}
  add(ranked[0]);
  if(tier==='ZERO'){
    // Different mechanisms can interact even when one isolated local loss is
    // small. Keep reliability as one paired factor rather than two of three.
    for(const group of ranked)if(!packages.some(p=>p.mechanism===group.mechanism))add(group);
  }
  for(const group of ranked)if(!packages.some(p=>p.equipmentId===group.equipmentId))add(group);
  for(const group of ranked)add(group);
  const design=packages.length?designScenarioPackages(packages):null;
  const changes=packages.flatMap(p=>p.changes),candidatePackages=design?design.designPoints.filter(point=>point.changes.length).map(point=>({packageIds:packages.filter((_,i)=>point.levels[i]===1).map(p=>p.packageId),changes:point.changes,siteCount:new Set(point.changes.map(c=>c.equipmentId)).size})):[];
  return {policy:'BASIC_AUTOMATIC_PACKAGES_V1',tier,maxFactors,packages,changes,factors:design?.factors||[],design,candidatePackages,maximumDesignPoints:design?.designPoints.length||0,
    screeningPackages:ranked.slice(0,Math.max(0,Math.min(16,screeningLimit))),eligible:source.length,eligiblePackages:ranked.length,omitted:Math.max(0,source.length-changes.length),omittedPackages:ranked.length-packages.length,
    interpretation:'A bounded shortlist evaluates complete intervention packages and selected factorial combinations. Preliminary isolated screens can inform the shortlist; physical confirmation and original-horizon verification remain separate.'};
}
export function scenarioSearchRun(run,level,confirmation=false,rounds=3,settings,equipment,context={}) {
  const profile=scenarioSearchProfile(level,settings,{...context,run,equipment});
  // Independent What-If horizons; replay configuration and scheduled commands stay intact.
  const copy={...run,durationMode:'FIXED',durationSeconds:confirmation==='validation'?Math.max(1800,Number(run.durationSeconds)||0):confirmation?profile.confirmationSeconds:profile.explorationSeconds,rounds};
  delete copy.shiftSeconds;delete copy.shiftHours;delete copy.shiftCount;
  // A runtime-target stop changes calendar exposure as the candidate improves.
  // What-If compares complete equal calendar horizons and records that choice.
  delete copy.effectiveRuntimeTargetSeconds;
  if(settings?.automaticBasic===true){
    const horizon=basicScenarioConfirmationHorizon(run,equipment||[],context);
    const scheduled=horizon.reason==='SCHEDULED_CONDITIONS';
    const sourceSeconds=Number(run.durationSeconds)||3600;
    const window=seconds=>scheduled?sourceSeconds:Math.min(sourceSeconds,seconds);
    delete copy.scenarioWarmupSeconds;
    copy.numericalResolution=settings.numericalResolution||'FAST';copy.scenarioFidelity='PHYSICAL_'+copy.numericalResolution+'_V1';copy.scenarioControlEvidenceVersion=1;
    const exposure=recommendedMechanismExposure({dynamicConfig:run,equipment:equipment||[],results:context.results},{phase:confirmation==='original'?'CONFIRMATION':['ranking','validation'].includes(confirmation)?'PILOT':'SCREENING',priorityEquipmentIds:context.priorityEquipmentIds,rounds,resolution:copy.numericalResolution});
    copy.mechanismExposure=exposure;
    copy.fullHorizonRequiredForApproval=true;
    if(confirmation==='validation'||confirmation==='diagnosis'||confirmation==='original'){
      copy.durationSeconds=confirmation==='original'?sourceSeconds:confirmation==='validation'?window(Math.max(horizon.seconds,exposure.seconds)):window(Math.max(900,exposure.seconds));
      copy.scenarioFidelity='PHYSICAL_PRECISE_V1';copy.numericalResolution='PRECISE';
    }else copy.durationSeconds=confirmation==='ranking'?(scheduled?sourceSeconds:Math.max(window(3600),horizon.seconds,exposure.seconds)):window(confirmation==='doe'||confirmation==='refinement'?Math.max(exposure.seconds,Math.min(3600,2*profile.explorationSeconds)):profile.explorationSeconds);
    return copy;
  }

  return copy;
}

// The intermediate screen selects where to spend simulation time; it never
// certifies a gain. Selection and independent confirmation retain the full day.
export function planScenarioFinalistRanking(run,level,candidateCount,options={}) {
  const settings=scenarioSearchSettings(options.searchSettings),profile=scenarioSearchProfile(level,settings,{...options,run,equipment:options.equipment}),fullRun=scenarioSearchRun(run,level,'validation',3,settings,options.equipment,options);
  const limit=Math.max(1,Math.min(candidateCount,Number.isInteger(options.fullHorizonFinalists)?options.fullHorizonFinalists:profile.fullHorizonFinalists));
  const screenRun=scenarioSearchRun(run,level,settings.automaticBasic?'physical-screen':true,3,settings,options.equipment,options);
  if(settings.automaticBasic){
    const horizon=basicScenarioConfirmationHorizon(run,options.equipment||[],options),rankRun=scenarioSearchRun(run,level,'ranking',3,settings,options.equipment,options);
    const staged=candidateCount>1;
    return {policy:'ZERO_PHYSICAL_RANKING_V1',staged,reason:staged?'SOURCE_SEED_PHYSICAL_RANKING':'ONE_FINALIST',screenRun,fullRun:rankRun,confirmationRun:fullRun,finalConfirmationRun:provisionalScenarioFullRun(run),fullHorizonRequiredForApproval:true,confirmationHorizon:horizon,fullHorizonFinalists:Math.min(2,candidateCount),screeningSeedOffset:0,rankingSeedOffset:0,confirmationSeedOffset:1000003,interpretation:'Matched physical '+(settings.numericalResolution||'FAST')+' experiments and independent PRECISE intermediate confirmation; no fluid model. Final confirmation uses the original horizon and numerical resolution with new paired seeds and pilot-based replications.'};
  }
  // A short prefix does not represent an entire shift/calendar/product program.
  // Keep every finalist when the run has explicit changes over time.
  const scheduled=!!(run.commands?.length||resolvePlannedStops({...run,tickSeconds:run.tickSeconds??.25}).events.length);
  const reason=scheduled?'SCHEDULED_CONDITIONS_REQUIRE_FULL_HORIZON':fullRun.durationSeconds<=2*screenRun.durationSeconds?'SHORT_CONFIGURED_HORIZON':candidateCount<=limit?'WITHIN_FULL_HORIZON_BUDGET':null;
  return {policy:'STAGED_FINALIST_RANKING_V1',staged:!reason,reason,screenRun,fullRun,fullHorizonFinalists:reason?candidateCount:limit,
    screeningSeedOffset:50003,rankingSeedOffset:100003,confirmationSeedOffset:1000003,
    interpretation:'A bounded intermediate screen may omit a configuration whose benefit emerges later. Final recommendations still require full-horizon ranking and independent confirmation; this is not a global optimum search.'};
}

export function selectScenarioFinalists(screened,baseline,limit) {
  const valid=screened.filter(item=>item?.changes?.length&&Number.isFinite(item.result?.throughput)&&Number.isFinite(item.result?.oee));
  // Compare paired gains only within the common intermediate horizon. Prefer
  // valid engineering, then observed OEE non-regression and throughput gain.
  const score=item=>item.result.throughput-baseline.throughput;
  valid.sort((a,b)=>Number(!!a.result.warnings?.length)-Number(!!b.result.warnings?.length)||Number(a.result.oee<baseline.oee-1e-9)-Number(b.result.oee<baseline.oee-1e-9)||score(b)-score(a));
  const chosen=[],combinations=new Set();
  const key=item=>item.changes.map(c=>c.equipmentId+':'+c.path).sort().join('|');
  function add(item){if(item&&!chosen.includes(item)){chosen.push(item);combinations.add(key(item));}}
  // Reliability interventions may show no event in a short prefix. Preserve
  // them for long-horizon review rather than declaring no benefit from silence.
  valid.filter(item=>item.changes.some(c=>c.path.startsWith('noiseProfile.reliability.'))).forEach(add);
  add(valid[0]);
  for(const item of valid)if(chosen.length<limit&&!combinations.has(key(item)))add(item);
  for(const item of valid)if(chosen.length<limit)add(item);
  return chosen;
}
// Progressive Basic gate: a negative short screen is not proof of no benefit.
 // Promote measured gains or one precautionary alternative when a short prefix
 // cannot represent the full run. Never expand the full-horizon budget.
export function selectProgressiveBasicFinalists(items,baseline,run,equipment=[],limit=1) {
  const valid=(items||[]).filter(item=>item?.changes?.length&&Number.isFinite(item.result?.throughput)&&Number.isFinite(item.result?.oee)&&(!baseline?.scenarioFidelity||item.result.scenarioFidelity===baseline.scenarioFidelity)&&(!baseline?.durationSeconds||item.result.durationSeconds===baseline.durationSeconds));
  const horizon=Number(baseline?.durationSeconds)||0,full=Math.max(1800,Number(run?.durationSeconds)||0);
  const short=horizon>0&&horizon<full,threshold=Math.max(.001,Math.abs(baseline?.throughput||0)*.001);
  const categories=run?.reliabilityCategories||{};
  const rare=run?.reliabilityEnabled!==false&&equipment.some(e=>{
    if(e.type==='CONVEYOR')return false;
    const split=e.processData?.equipment?.stopInputs,r=e.noiseProfile?.reliability;
    const pairs=split?['minor','major'].filter(k=>categories[k]!==false).map(k=>split[k]):categories.general!==false?[r]:[];
    return pairs.some(pair=>pair?.mttrMinutes>0&&pair.mtbfMinutes*60>horizon/2);
  });
  const scheduled=short&&!!(run?.commands?.length||resolvePlannedStops({...run,tickSeconds:run?.tickSeconds??.25}).events.length);
  const slowFill=short&&equipment.some(e=>{
    const length=e.processData?.geometry?.lactMm,speed=e.processData?.accumulation?.conveyorSpeedMmPerSecond;
    return e.type==='CONVEYOR'&&length>0&&speed>0&&length/speed>horizon/4;
  });
  const reasons=[...(short&&rare?['RARE_FAILURE_EXPOSURE']:[]),...(scheduled?['SCHEDULED_CONDITIONS']:[]),...(slowFill?['LONG_TRANSPORT_TRANSIT']:[]),...(short&&!(baseline?.throughput>0)?['STARTUP_OR_NO_OUTPUT']:[])];
  const baseRounds=new Map((baseline?.roundMetrics||[]).map(row=>[row.seed,row]));
  const scored=valid.map(item=>{
    const value=item.result,delta=value.throughput-baseline.throughput;
    const paired=(value.roundMetrics||[]).map(row=>row.throughput-(baseRounds.get(row.seed)?.throughput??NaN));
    const matched=paired.length>=3&&paired.length===baseRounds.size&&paired.every(Number.isFinite);
    return {item,delta,meanOee:value.oee-baseline.oee,potential:delta>threshold||(matched&&paired.some(d=>d>threshold)),uncertain:!matched};
  }).sort((a,b)=>Number(!a.potential)-Number(!b.potential)||Number(!!a.item.result.warnings?.length)-Number(!!b.item.result.warnings?.length)||Number(a.meanOee<0)-Number(b.meanOee<0)||b.delta-a.delta);
  if(scored.some(item=>item.uncertain))reasons.push('INCOMPLETE_PAIRED_SCREEN');
  const approximate=baseline?.scenarioFidelity==='FLUID_SCREEN_V1';
  if(approximate)reasons.push('APPROXIMATE_SCREEN_REQUIRES_PHYSICAL_PROBE');
  const promising=scored.filter(item=>item.potential),budget=Math.max(1,Math.min(3,limit)),chosen=[];
  const keys=row=>new Set(row.item.changes.map(c=>c.packageId||c.equipmentId+':'+c.path));
  const distance=(a,b)=>{const x=keys(a),y=keys(b);return 1-[...x].filter(k=>y.has(k)).length/new Set([...x,...y]).size;};
  if(promising.length)chosen.push(promising[0]);
  // Do not spend all physical checks on near-duplicate fluid winners. Retain
  // a distinct sensor/control hypothesis even when fluid pulses are invisible.
  if(budget>1&&chosen.length){
    const sensor=row=>row.item.changes.some(c=>/sensor|timedelay|lpPrimeMm/i.test(c.path));
    const controlOnly=row=>sensor(row)&&!row.item.changes.some(c=>c.path.startsWith('noiseProfile.reliability.')||c.interventionType==='REPLACEMENT'||c.interventionType==='ACCUMULATION');
    const control=scored.find(row=>!chosen.includes(row)&&controlOnly(row)&&(approximate||row.potential))|| (approximate?scored.find(row=>!chosen.includes(row)&&sensor(row)&&distance(row,chosen[0])>=.5):null);
    if(control)chosen.push(control);
  }
  while(chosen.length<budget&&promising.some(row=>!chosen.includes(row))){
    const pool=promising.filter(row=>!chosen.includes(row));
    chosen.push(pool.find(row=>chosen.every(prior=>distance(row,prior)>=.5))||pool[0]);
  }
  const lateMechanism=item=>item.item.changes.some(change=>change.path.startsWith('noiseProfile.reliability.')||change.interventionType==='ACCUMULATION'||change.interventionType==='REPLACEMENT');
  if(!chosen.length&&reasons.length&&scored.length)chosen.push((rare&&short?scored.find(lateMechanism):null)||scored[0]);
  if(chosen.length===1&&budget>1&&reasons.length){
    const sensor=item=>item.item.changes.some(c=>/sensor|timedelay|lpPrimeMm/i.test(c.path));
    const late=(approximate?scored.find(item=>!chosen.includes(item)&&sensor(item)):null)||scored.find(item=>!chosen.includes(item)&&lateMechanism(item))||(approximate?scored.find(item=>!chosen.includes(item)):null);
    if(late)chosen.push(late);
  }
  return {selected:chosen.map(row=>row.item),evaluated:valid.length,promising:promising.length,omitted:valid.length-chosen.length,precautionary:chosen.some(row=>!row.potential),reasons,threshold,
    outcome:chosen.length?'PROMOTE':valid.length?'NO_PROMISING_CANDIDATE':'NO_FEASIBLE_CANDIDATE',
    interpretation:'Bounded preliminary selection only. Omitted candidates may improve over a longer horizon or outside the tested levels; a promoted candidate still requires independent physical confirmation and verification on the original run.'};
}

export function scenarioConfirmationNeedsMore(base,candidate) {
  const a=base?.roundMetrics,b=candidate?.roundMetrics;
  if(!a||!b||a.length!==3||b.length!==3)return false;
  const differences=b.map((row,i)=>row.throughput-a[i].throughput);
  const mean=differences.reduce((sum,value)=>sum+value,0)/3;
  const sd=Math.sqrt(differences.reduce((sum,value)=>sum+(value-mean)**2,0)/2);
  // Paired 95% t interval, df=2. Extra rounds are confirmation, never winner selection.
  return mean-4.3026527299*sd/Math.sqrt(3)<=Math.max(.001,Math.abs(base.throughput)*.001);
}

export function scenarioPairedEvidence(base,candidate) {
  const a=base?.roundMetrics,b=candidate?.roundMetrics;
  if(!a||!b||a.length!==b.length||a.length<6||a.some((r,i)=>r.seed!==b[i].seed))return {stable:false,reason:'MATCHED_SIX_ROUNDS_REQUIRED'};
  const deltas=b.map((r,i)=>r.throughput-a[i].throughput);
  if(deltas.some(x=>!Number.isFinite(x)))return {stable:false,reason:'INVALID_METRICS'};
  const mean=deltas.reduce((s,x)=>s+x,0)/deltas.length;
  const sd=Math.sqrt(deltas.reduce((s,x)=>s+(x-mean)**2,0)/(deltas.length-1));
  // Six paired replications; conservative t critical also for larger sample counts.
  const lower=mean-2.5705818366*sd/Math.sqrt(deltas.length),split=Math.floor(deltas.length/2);
  const blockMeans=[deltas.slice(0,split),deltas.slice(split)].map(v=>v.reduce((s,x)=>s+x,0)/v.length);
  const threshold=Math.max(.001,Math.abs(base.throughput)*.001);
  return {mean,lower,blockMeans,threshold,rounds:deltas.length,stable:lower>threshold&&blockMeans.every(x=>x>threshold)&&candidate.oee>=base.oee-1e-9,interpretation:'Exploratory paired interval and two seed blocks; no multiple-comparison adjustment or plant guarantee.'};
}

// Decide the confirmation sample size from the finalist-ranking pilot before
// looking at the independent confirmation. No optional stopping on its p-value.
export function planScenarioConfirmation(base,candidate,methodology={},options={}) {
  const issue=scenarioComparisonEvidenceIssue(base,candidate);
  if(options.automaticBasic&&[base,candidate].some(value=>value?.scenarioFidelity&&!PHYSICAL_SCENARIO_FIDELITIES.has(value.scenarioFidelity)))return {rounds:null,status:'BASIC_PHYSICAL_PILOT_REQUIRED',policy:'FIXED_SAMPLE_INDEPENDENT_CONFIRMATION'};
  if(issue)return {rounds:null,status:issue,policy:'FIXED_SAMPLE_INDEPENDENT_CONFIRMATION'};
  const baseSeeds=base.roundMetrics.map(row=>row.seed),candidateSeeds=candidate.roundMetrics.map(row=>row.seed);
  if(!scenarioValidConfirmationPilotSeeds(baseSeeds)||!scenarioValidConfirmationPilotSeeds(candidateSeeds)||baseSeeds.length!==candidateSeeds.length||baseSeeds.some(seed=>!candidateSeeds.includes(seed)))return {rounds:null,status:'INVALID_PILOT_REPLICATIONS',policy:'FIXED_SAMPLE_INDEPENDENT_CONFIRMATION'};
  const settings=methodology?.replications||{};
  const resolution=Object.hasOwn(SCENARIO_RESOLUTION_BUDGETS,options.numericalResolution)?options.numericalResolution:'FAST';
  const automaticCaps={FAST:6,BALANCED:9,PRECISE:12},automaticMinimum={FAST:3,BALANCED:4,PRECISE:6};
  const maxRounds=options.automaticBasic?Math.max(3,Math.min(automaticCaps[resolution],settings.maximum??automaticCaps[resolution])):settings.maximum??30;
  const replicationOptions={minRounds:options.automaticBasic?Math.min(maxRounds,Math.max(3,settings.minimum??automaticMinimum[resolution])):settings.minimum??3,maxRounds,
    confidenceLevel:settings.confidenceLevel??.95,relativePrecision:settings.relativePrecision??.005};
  if(settings.absolutePrecision!==undefined)replicationOptions.absolutePrecision=settings.absolutePrecision;
  const plan=planScenarioReplications(base,candidate,replicationOptions);
  let minimumPracticalGain;
  try{minimumPracticalGain=scenarioPracticalGain({throughput:plan.baselineMeanThroughput,unitOfFlow:base.unitOfFlow},methodology||{});}catch(error){return {...plan,rounds:null,status:error.message||'INVALID_CONFIRMATION_OBJECTIVE',policy:'FIXED_SAMPLE_INDEPENDENT_CONFIRMATION'};}
  return {...plan,...(options.automaticBasic?{automaticBasic:true,basicReplicationCap:replicationOptions.maxRounds,precisionAllocationResolution:resolution}:{}),policy:'FIXED_SAMPLE_INDEPENDENT_CONFIRMATION',comparisonDurationSeconds:base.durationSeconds,comparisonUnitOfFlow:base.unitOfFlow,
    pilotRole:'FINALIST_RANKING_ONLY',minimumPracticalGain,
    interpretation:'Sample size is fixed using separate pilot seeds. A capped plan may not achieve the requested precision; input and model uncertainty are not estimated by replication.'};
}

export function scenarioPracticalGain(base,methodology={}) {
  const objective=methodology.objective||{},supplied=objective.minimumPracticalGain;
  if(supplied!==undefined&&(!Number.isFinite(supplied)||supplied<0))throw Error('SCENARIO_INVALID_PRACTICAL_GAIN');
  // OEE targets are in percentage points and must never become flow-rate limits.
  if(objective.metric&& !['throughput','oee'].includes(objective.metric))throw Error('SCENARIO_INVALID_OBJECTIVE_METRIC');
  if(supplied!==undefined&&objective.metric!=='oee'&&objective.unit){
    const unit=base?.unitOfFlow||'units';
    if(objective.unit!==unit+'/min'&&!(unit==='bottles'&&objective.unit==='bpm'))throw Error('SCENARIO_INVALID_OBJECTIVE_UNIT');
  }
  return Math.max(.001,Math.abs(base?.throughput||0)*.001,objective.metric==='oee'?0:supplied??0);
}

export function assessScenarioConfirmation(base,candidate,plan,methodology={}) {
  const planIssue=scenarioConfirmationPlanIssue(plan,methodology);
  const fullClaimed=plan?.fullHorizonPolicy!==undefined||plan?.fullHorizonSourceInputSignature!==undefined||plan?.expectedFidelity!==undefined;
  const fullIssue=fullClaimed?scenarioFullHorizonFidelityIssue(base,candidate,plan):null;
  const fidelityIssue=fullClaimed?fullIssue!==null:plan?.automaticBasic&&(base?.scenarioFidelity!=='PHYSICAL_PRECISE_V1'||candidate?.scenarioFidelity!=='PHYSICAL_PRECISE_V1');
  const evidenceIssue=fidelityIssue?'BASIC_PRECISE_CONFIRMATION_REQUIRED':scenarioComparisonEvidenceIssue(base,candidate,plan);
  const statisticalEvidence=scenarioPairedSummary(base,candidate,{confidenceLevel:plan?.confidenceLevel??methodology?.replications?.confidenceLevel??.95});
  const threshold=planIssue?null:plan.minimumPracticalGain,throughput=statisticalEvidence.metrics?.throughput,oee=statisticalEvidence.metrics?.oee;
  const pilotSeeds=Array.isArray(plan?.pilotSeeds)?plan.pilotSeeds:[];
  const independent=statisticalEvidence.available&&!(statisticalEvidence.seedIds||[]).some(seed=>pilotSeeds.includes(seed));
  const complete=!planIssue&&!evidenceIssue&&statisticalEvidence.available&&statisticalEvidence.n===plan?.rounds&&independent;
  const inference=throughput?.inferenceAvailable!==false&&Number.isFinite(throughput?.lower)&&Number.isFinite(throughput?.upper);
  const descriptive=throughput?.reason==='ZERO_OBSERVED_VARIANCE'&&statisticalEvidence.n>=Math.min(6,plan?.rounds||6);
  const nonRegression=Number.isFinite(oee?.mean)&&oee.mean>=-1e-9;
  const passed=!!(complete&&nonRegression&&(inference?throughput.lower>threshold:descriptive&&throughput.mean>threshold));
  const halfWidth=inference?(throughput.upper-throughput.lower)/2:null;
  return {passed,...(fullClaimed?{fullHorizonEvidence:{valid:fullIssue===null,reason:fullIssue,expectedFidelity:plan.expectedFidelity}}:{}),kind:inference?'PAIRED_CONFIDENCE_INTERVAL':descriptive?'DESCRIPTIVE_REPRODUCTION':'INFERENCE_UNAVAILABLE',
    reason:planIssue||evidenceIssue||(!independent?'INDEPENDENT_SEEDS_REQUIRED':!complete?'INCOMPLETE_CONFIRMATION':!nonRegression?'OEE_REGRESSION':passed?null:inference?'PRACTICAL_GAIN_NOT_ESTABLISHED':'INFERENCE_UNAVAILABLE'),
    threshold,statisticalEvidence,oeeGuard:{observedMeanDelta:oee?.mean??null,passed:nonRegression,statisticalNonInferiorityEstablished:false},precision:{targetHalfWidth:plan?.targetHalfWidth??null,achievedHalfWidth:halfWidth,
      met:halfWidth===null||!Number.isFinite(plan?.targetHalfWidth)||plan.targetHalfWidth<=0?null:halfWidth<=plan.targetHalfWidth,plannedRounds:plan?.rounds??null,requiredRounds:plan?.requiredRounds??null,capped:plan?.capped===true},
    interpretation:descriptive?'The gain repeated without observed variance; no confidence interval or statistical certainty is claimed.':
      'Paired independent confirmation applies to the simulated model and recorded conditions; it does not establish intervention feasibility, economic value or plant validation.'};
}

function scenarioFullHorizonFidelityIssue(base,candidate,plan){
  if(plan.fullHorizonPolicy!=='FULL_HORIZON_NEW_SEEDS_V1'||typeof plan.fullHorizonSourceInputSignature!=='string')return 'FULL_HORIZON_SOURCE_REQUIRED';
  let source;
  try{
    source=JSON.parse(plan.fullHorizonSourceInputSignature);
    if(!Array.isArray(source?.equipment)||!source.equipment.length||source.run?.engineId!=='ST_CURRENT'||typeof source.unitOfFlow!=='string')return 'INVALID_FULL_HORIZON_SOURCE';
    function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));return value;}
    const rebuilt=JSON.parse(canonicalSimulationInputSignature({case:{equipment:source.equipment,unitOfFlow:source.unitOfFlow},run:source.run}));
    if(JSON.stringify(canonical(source))!==JSON.stringify(canonical(rebuilt)))return 'FULL_HORIZON_SOURCE_VERSION_OR_SIGNATURE_MISMATCH';
  }catch(_){return 'INVALID_FULL_HORIZON_SOURCE';}
  const run=source.run;
  if(!(Number.isFinite(run.durationSeconds)&&run.durationSeconds>0)||run.effectiveRuntimeTargetSeconds!==undefined||run.durationSeconds!==plan.comparisonDurationSeconds||base?.durationSeconds!==run.durationSeconds||candidate?.durationSeconds!==run.durationSeconds)return 'FULL_HORIZON_CALENDAR_MISMATCH';
  const resolution=run.numericalResolution??'PRECISE',fidelity='PHYSICAL_'+resolution+'_V1';
  if(!PHYSICAL_SCENARIO_FIDELITIES.has(fidelity)||plan.expectedFidelity!==fidelity||base?.scenarioFidelity!==fidelity||candidate?.scenarioFidelity!==fidelity)return 'FULL_HORIZON_SOURCE_FIDELITY_MISMATCH';
  const unit=value=>{const key=String(value||'units').toLowerCase();return key==='bottle'?'bottles':key==='case'?'cases':key;};
  const reference=scenarioObjectiveReference({equipment:source.equipment,unitOfFlow:source.unitOfFlow},run);
  if(!reference.available||unit(plan.comparisonUnitOfFlow)!==reference.unitOfFlow||unit(base?.unitOfFlow)!==reference.unitOfFlow||unit(candidate?.unitOfFlow)!==reference.unitOfFlow)return 'FULL_HORIZON_SOURCE_UNIT_MISMATCH';
  const formatted=Array.isArray(run.productCatalog)&&run.productCatalog.some(product=>product.id===(run.initialFormatId??run.initialProductId));
  if(formatted&&[base,candidate].some(value=>value.formatSignature!==reference.formatSignature))return 'FULL_HORIZON_SOURCE_FORMAT_MISMATCH';
  if(!Number.isSafeInteger(run.seed)||!Number.isSafeInteger(run.rounds)||run.rounds<1||!Number.isInteger(plan.rounds)||plan.rounds<3||plan.rounds>12)return 'INVALID_FULL_HORIZON_SEEDS_OR_SAMPLE';
  const seedModulus=2147483647,normalize=value=>value>>>0;
  const oldSeeds=new Set();for(const offset of [0,50003,100003,500009,1000003])for(let i=0;i<12;i++)oldSeeds.add(normalize((run.seed+offset)%seedModulus+i));
  for(const value of [base,candidate]){
    if(!Array.isArray(value.roundMetrics)||value.roundMetrics.some(row=>!Number.isInteger(row.seed)||oldSeeds.has(normalize(row.seed))||((normalize(row.seed)-normalize(run.seed)+4294967296)%4294967296)<run.rounds))return 'FULL_HORIZON_NEW_SEEDS_REQUIRED';
  }
  return null;
}

function scenarioValidConfirmationPilotSeeds(seeds) {
  return Array.isArray(seeds)&&seeds.length>=3&&seeds.every(Number.isInteger)&&new Set(seeds).size===seeds.length;
}

// A saved plan is evidence, not authority to reduce its own acceptance threshold.
// Reconstruct the minimum from its recorded pilot mean and current methodology;
// never derive a new threshold from the already-observed confirmation baseline.
function scenarioConfirmationPlanIssue(plan,methodology) {
  if(!plan||typeof plan!=='object'||Array.isArray(plan))return 'CONFIRMATION_PLAN_REQUIRED';
  if(plan.policy!=='FIXED_SAMPLE_INDEPENDENT_CONFIRMATION')return 'INVALID_CONFIRMATION_POLICY';
  if(!Number.isFinite(plan.baselineMeanThroughput)||plan.baselineMeanThroughput<0||!scenarioValidConfirmationPilotSeeds(plan.pilotSeeds))return 'INVALID_CONFIRMATION_PILOT';
  if(!Number.isInteger(plan.rounds)||plan.rounds<3)return 'INVALID_CONFIRMATION_SAMPLE_SIZE';
  if(!Number.isFinite(plan.confidenceLevel)||plan.confidenceLevel<=0||plan.confidenceLevel>=1)return 'INVALID_CONFIRMATION_CONFIDENCE';
  if(!Number.isFinite(plan.comparisonDurationSeconds)||plan.comparisonDurationSeconds<=0||typeof plan.comparisonUnitOfFlow!=='string'||!plan.comparisonUnitOfFlow.trim())return 'INVALID_CONFIRMATION_COMPARISON';
  if(!Number.isFinite(plan.minimumPracticalGain)||plan.minimumPracticalGain<0)return 'INVALID_PRACTICAL_GAIN_THRESHOLD';
  let minimum;
  try{minimum=scenarioPracticalGain({throughput:plan.baselineMeanThroughput,unitOfFlow:plan.comparisonUnitOfFlow},methodology||{});}catch(error){return error.message||'INVALID_CONFIRMATION_OBJECTIVE';}
  if(plan.minimumPracticalGain<minimum)return 'PRACTICAL_GAIN_THRESHOLD_REDUCED';
  return null;
}

// Shared by browser confirmation and the saved-evidence server path. Aggregates
// used in economics must describe the same complete observations as the tests.
function scenarioComparisonEvidenceIssue(base,candidate,plan) {
  if(base?.scenarioFidelity&&candidate?.scenarioFidelity&&base.scenarioFidelity!==candidate.scenarioFidelity&&base.scenarioFidelity!=='ORIGINAL_PHYSICAL_RUN')return 'INCOMPATIBLE_SCENARIO_FIDELITY';
  if(!base||!candidate||!Number.isFinite(base.durationSeconds)||base.durationSeconds<=0||candidate.durationSeconds!==base.durationSeconds)return 'INCOMPATIBLE_CALENDAR_HORIZONS';
  if(typeof base.unitOfFlow!=='string'||!base.unitOfFlow||candidate.unitOfFlow!==base.unitOfFlow)return 'INCOMPATIBLE_FLOW_UNITS';
  if(plan?.comparisonDurationSeconds!==undefined&&plan.comparisonDurationSeconds!==base.durationSeconds)return 'CONFIRMATION_HORIZON_CHANGED';
  if(plan?.comparisonUnitOfFlow!==undefined&&plan.comparisonUnitOfFlow!==base.unitOfFlow)return 'CONFIRMATION_UNIT_CHANGED';
  for(const value of [base,candidate]){
    if(!Array.isArray(value.roundMetrics)||!value.roundMetrics.length)return 'MISSING_REPLICATION_METRICS';
    if(value.roundMetrics.some(row=>row?.durationSeconds!==value.durationSeconds))return 'INCOMPATIBLE_REPLICATION_HORIZONS';
    for(const metric of ['throughput','oee']){
      if(!Number.isFinite(value[metric])||value[metric]<0||value.roundMetrics.some(row=>!Number.isFinite(row[metric])||row[metric]<0))return 'INVALID_REPLICATION_METRICS';
      const mean=value.roundMetrics.reduce((sum,row)=>sum+row[metric],0)/value.roundMetrics.length;
      if(Math.abs(mean-value[metric])>1e-7*Math.max(1,Math.abs(mean)))return 'AGGREGATES_DO_NOT_MATCH_REPLICATIONS';
    }
  }
  return null;
}

// Absolute source comparison is a second, descriptive gate, not a statistical
// replication or a replacement for the independent short-window experiment.
// The saved baseline is reused only after the normal source readiness check.
export function scenarioOriginalVerificationPlan(simulation){
  const readiness=scenarioSourceReadiness(simulation);
  if(!readiness.ready)return {ready:false,reason:readiness.reason||'SOURCE_NOT_READY'};
  const result=simulation.results,provenance=JSON.parse(result.inputSignature),run={...provenance.run};
  if(run.effectiveRuntimeTargetSeconds!==undefined)return {ready:false,reason:'VARIABLE_CALENDAR_RUNTIME_TARGET'};
  const duration=result.durationSeconds,rows=result.batch?.rows||(run.rounds===1?[result]:[]);
  if(run.durationSeconds!==duration||!Array.isArray(rows)||rows.length!==run.rounds)return {ready:false,reason:'SOURCE_HORIZON_MISMATCH'};
  const rawBaseline={...extractScenarioObjectiveMetrics({...result,unitOfFlow:result.unitOfFlow||readiness.unitOfFlow}),cacheSource:'SAVED_ORIGINAL_SIMULATION',scenarioFidelity:'ORIGINAL_PHYSICAL_RUN'};
  const issue=scenarioComparisonEvidenceIssue(rawBaseline,rawBaseline);
  if(issue)return {ready:false,reason:issue};
  const reportedOee=result.batch?.statistics?.lineOeePercent?.mean??result.summary?.lineOeePercent;
  const reportedThroughput=result.batch?.statistics?.throughputPerMinute?.mean??(result.batch?.statistics?.outputCount?.mean??result.summary?.outputCount)/duration*60;
  if(!Number.isFinite(reportedOee)||!Number.isFinite(reportedThroughput)||Math.abs(reportedOee-rawBaseline.oee)>1e-6||Math.abs(reportedThroughput-rawBaseline.throughput)>1e-6*Math.max(1,rawBaseline.throughput))return {ready:false,reason:'SOURCE_AGGREGATE_MISMATCH'};
  const reference=scenarioObjectiveReference({...simulation,unitOfFlow:provenance.unitOfFlow},run,{unitOfFlow:rawBaseline.unitOfFlow});
  const baseline=normalizeScenarioObjective(rawBaseline,reference);
  if(!baseline.objectiveNormalization?.available)return {ready:false,reason:baseline.objectiveNormalization?.reason||'OBJECTIVE_REFERENCE_UNAVAILABLE'};
  return {ready:true,run:{...run,scenarioObjectiveReference:reference},inputUnit:provenance.unitOfFlow,baseline,sourceInputSignature:result.inputSignature};
}

// The original source establishes calendar, numerical fidelity and the fixed
// objective reference. Its saved outcomes are NOT the baseline for this new
// experiment: both configurations must be simulated on the new paired seeds.
export function scenarioFullHorizonConfirmationPlan(simulation,pilotPlan,{rounds,seedOffset=2000003}={}){
  const policy='FULL_HORIZON_NEW_SEEDS_V1',source=scenarioOriginalVerificationPlan(simulation);
  const fail=reason=>({ready:false,policy,reason});
  if(!source.ready)return fail(source.reason||'SOURCE_NOT_READY');
  const requestedRounds=rounds??pilotPlan?.rounds;
  if(!Number.isInteger(requestedRounds)||requestedRounds<3)return fail('FULL_HORIZON_REPLICATION_PLAN_REQUIRED');
  if(!Number.isSafeInteger(seedOffset)||seedOffset<=0||seedOffset>2147483647)return fail('INVALID_FULL_HORIZON_SEED_OFFSET');
  const count=Math.min(12,requestedRounds),sourceSeed=Number(source.run.seed);
  if(!Number.isInteger(sourceSeed))return fail('INVALID_SOURCE_SEED');
  const seedModulus=2147483647,normalize=value=>value>>>0,used=new Set((source.baseline.roundMetrics||[]).map(r=>normalize(r.seed)));
  // Reserve every stream range used by the current and legacy short stages,
  // including intervals that the caller has not yet attached to pilotPlan.
  for(const offset of [0,50003,100003,500009,1000003]){
    const start=(sourceSeed+offset)%seedModulus;
    for(let i=0;i<12;i++)used.add(normalize(start+i));
  }
  for(const key of ['pilotSeeds','confirmationSeeds','seedIds','excludedSeeds'])if(Array.isArray(pilotPlan?.[key]))for(const seed of pilotPlan[key])if(Number.isInteger(seed))used.add(normalize(seed));
  if(Number.isInteger(pilotPlan?.run?.seed))for(let i=0;i<Math.min(12,pilotPlan.run.rounds||count);i++)used.add(normalize(pilotPlan.run.seed+i));
  const initialOffset=Math.max(1000015,seedOffset);let seed=(sourceSeed+initialOffset)%seedModulus,attempt=0;
  while(attempt++<1024){
    if(seed+count>=seedModulus)seed=0;
    if(Array.from({length:count},(_,i)=>seed+i).every(value=>!used.has(normalize(value))))break;
    seed++;
  }
  if(attempt>1024)return fail('INDEPENDENT_SEED_RANGE_UNAVAILABLE');
  const numericalResolution=['FAST','BALANCED','PRECISE'].includes(source.run.numericalResolution)?source.run.numericalResolution:'PRECISE';
  const run={...source.run,rounds:count,seed,numericalResolution,scenarioFidelity:'PHYSICAL_'+numericalResolution+'_V1',scenarioControlEvidenceVersion:1,
    comparisonBasis:'FULL_ORIGINAL_CALENDAR_NEW_SEEDS',fullHorizonRequiredForApproval:true};
  const confirmationPlan=pilotPlan?{...pilotPlan,rounds:count,comparisonDurationSeconds:run.durationSeconds,comparisonUnitOfFlow:source.baseline.unitOfFlow,
    requiredRounds:null,plannedHalfWidth:null,capped:pilotPlan.capped===true||requestedRounds>count,
    fullHorizonPolicy:policy,fullHorizonSourceInputSignature:source.sourceInputSignature,expectedFidelity:run.scenarioFidelity,allocationPilotDurationSeconds:pilotPlan.comparisonDurationSeconds??null,
    precisionTransfer:'NOT_GUARANTEED_AT_DIFFERENT_HORIZON'}:null;
  return {ready:true,policy,reason:null,run,inputUnit:source.inputUnit,sourceInputSignature:source.sourceInputSignature,
    originalDurationSeconds:source.run.durationSeconds,sourceSeed,requestedSeedOffset:seedOffset,seedOffset:(seed-sourceSeed+seedModulus)%seedModulus,
    confirmationSeeds:Array.from({length:count},(_,i)=>seed+i),confirmationPlan,requestedRounds,replicationCap:12,replicationAllocationCapped:requestedRounds>count,
    baselineMustBeRerun:true,comparisonUsesSavedBaseline:false,precisionGuaranteed:false,
    interpretation:'Run the unchanged base and every finalist on these same new seeds, original calendar horizon and original physical numerical resolution. Saved source metrics establish provenance and the fixed ideal only; they are never substituted for the new baseline. Replication count is a bounded allocation from the separate pilot, not a guarantee of full-horizon precision. Reuse a measured baseline only for this exact run and objective reference.'};
}
export function assessScenarioOriginalVerification(simulation,candidate,changes){
  const plan=scenarioOriginalVerificationPlan(simulation),policy='MATCHED_ORIGINAL_HORIZON_V1';
  if(!plan.ready)return {policy,passed:false,status:'NOT_EVALUATED',reason:plan.reason};
  const baseline=plan.baseline,run={durationSeconds:plan.run.durationSeconds,rounds:plan.run.rounds,seed:plan.run.seed,numericalResolution:plan.run.numericalResolution||'PRECISE',engineId:plan.run.engineId,comparisonBasis:'ORIGINAL_FIXED_CALENDAR'};
  const common={policy,baseline,run,candidate:candidate||null,unitOfFlow:baseline.unitOfFlow,durationSeconds:run.durationSeconds,rounds:run.rounds,interpretation:'Descriptive comparison with the exact original horizon, resolution and seeds. Independent short-window statistical evidence is separate; one original round is not an independent confidence interval.'};
  if(!candidate)return {...common,passed:false,status:'NOT_EVALUATED',reason:'CANDIDATE_REQUIRED'};
  let expected;try{const model=applyScenarioChanges(simulation,changes,{previewOnly:true});expected=canonicalSimulationInputSignature({case:{equipment:equipmentWithRecordedInactiveReliability(model.equipment,candidate.inputSignature),unitOfFlow:plan.inputUnit},run:plan.run});}catch(_){return {...common,passed:false,status:'INVALID',reason:'CANDIDATE_CONFIGURATION_INVALID'};}
  const issue=scenarioComparisonEvidenceIssue(baseline,candidate);
  const matched=baseline.roundMetrics.length===candidate.roundMetrics?.length&&baseline.roundMetrics.every(row=>candidate.roundMetrics.some(r=>r.seed===row.seed));
  if(issue||!matched||candidate.inputSignature!==expected)return {...common,passed:false,status:'INVALID',reason:issue||(!matched?'ORIGINAL_SEEDS_MISMATCH':'ORIGINAL_INPUT_SIGNATURE_MISMATCH')};
  const delta={oeePercentagePoints:candidate.oee-baseline.oee,throughputPerMinute:candidate.throughput-baseline.throughput};
  const threshold=scenarioPracticalGain(baseline,simulation.whatIf?.methodology||{});
  const overflowGuard=Number.isFinite(baseline.overflowUnits)&&Number.isFinite(candidate.overflowUnits)&&candidate.overflowUnits<=baseline.overflowUnits+1e-6;
  const passed=delta.throughputPerMinute>threshold&&delta.oeePercentagePoints>=-1e-9&&(!changes.every(c=>zeroFlowChangeAllowed(c,simulation.equipment))||overflowGuard);
  return {...common,passed,status:passed?'VERIFIED':'NO_ORIGINAL_HORIZON_IMPROVEMENT',reason:passed?null:changes.every(c=>zeroFlowChangeAllowed(c,simulation.equipment))&&!overflowGuard?'ORIGINAL_OVERFLOW_INCREASED':'ORIGINAL_HORIZON_GAIN_NOT_ESTABLISHED',threshold,delta};
}

// Mechanism-oriented diagnostic. Never infer a PLC root cause from counts;
// use them to allocate physical experiments. Replicated scalar metrics are
// means; a legacy zone snapshot is explicitly a representative round only.
export function scenarioControlDiagnostics(result,equipment=[],config={}){
  if(!result?.summary||!(result.durationSeconds>0))return null;
  const duration=result.durationSeconds,minutes=duration/60,rows=result.batch?.rows||[],rounds=result.batch?.rounds||1;
  const finite=v=>Number.isFinite(v)?v:null,ratio=(a,b)=>Number.isFinite(a)&&b>0?a/b:null;
  const metric=(id,key)=>{
    const mean=result.batch?.equipmentStatistics?.[id]?.[key]?.mean;
    return finite(Number.isFinite(mean)?mean:rounds===1?result.equipmentMetrics?.[id]?.[key]:null);
  };
  const machines=equipment.filter(e=>e.type!=='CONVEYOR'&&e.processData?.role!=='CONVEYOR').map(e=>{
    const output=metric(e.id,'outputCount'),ramps=metric(e.id,'startRampCount'),failures=metric(e.id,'failureCount');
    const rampSeconds=metric(e.id,'startRampSeconds'),primeSeconds=metric(e.id,'waitingForPrimeSeconds');
    return {equipmentId:e.id,name:e.name,outputCount:output,startRampCount:ramps,startRampSeconds:rampSeconds,
      stopTransitionCount:metric(e.id,'stopTransitionCount'),repairRestartCount:metric(e.id,'repairRestartCount'),
      failureCount:failures,failureSeconds:metric(e.id,'failureSeconds'),microStopSeconds:metric(e.id,'microStopSeconds'),starvedSeconds:metric(e.id,'starvedSeconds'),waitingForPrimeSeconds:primeSeconds,
      backupStopSeconds:metric(e.id,'backupStopSeconds'),blockedSeconds:metric(e.id,'blockedSeconds'),
      rampPercent:Number.isFinite(rampSeconds)?100*rampSeconds/duration:null,primeWaitPercent:Number.isFinite(primeSeconds)?100*primeSeconds/duration:null,
      rampsPerOutput:ratio(ramps,output),rampsPerMinute:ratio(ramps,minutes),rampFailureRatio:ratio(ramps,failures),
      repeatedStarts:Number.isFinite(ramps)&&ramps>=10&&((ratio(ramps,output)??0)>=.25||ramps>5*Math.max(1,failures??0))};
  });
  const zones=Object.values(result.accumulationZoneMetrics||{}).filter(z=>z.ownerEquipmentId).map(z=>{
    const e=equipment.find(e=>e.id===z.ownerEquipmentId),native=e?.processData;
    const observations=rows.map(row=>row.conveyorResults?.find(r=>r.id===z.id||r.ownerEquipmentId===z.ownerEquipmentId));
    const meanAvailable=observations.length===rounds&&observations.every(r=>r&&Number.isFinite(r.backupTriggerCount)&&Number.isFinite(r.primeTriggerCount));
    const read=key=>meanAvailable&&observations.every(r=>Number.isFinite(r[key]))?observations.reduce((sum,r)=>sum+r[key]/rounds,0):finite(z[key]);
    const packageLength=z.productLengthMm??native?.upstream?.packageLengthMm,speed=z.conveyorSpeedMmPerSecond;
    const pulse=ratio(packageLength,speed),delay=finite(native?.accumulation?.blockedTimeDelaySeconds??native?.speedAndSensors?.blockedTimeDelaySeconds);
    const bt=read('backupTriggerCount'),bp=read('backupPassedUnits'),pt=read('primeTriggerCount'),pp=read('primePassedUnits');
    // All observed episode values below are per-round means for this zone.
    const signals=[],observedValues={};
    function signal(kind,field,value,en,es,unit){
      if(Number.isFinite(value))observedValues[field]=value;
      if(Number.isFinite(value)&&value>0)signals.push({kind,field,value,en,es,unit});
    }
    const observed=observations.length===rounds&&observations.every(r=>r?.observer?.version===1)?observations.map(r=>r.observer):rounds===1&&z.observer?.version===1?[z.observer]:[];
    const mean=get=>observed.length&&observed.every(o=>Number.isFinite(get(o)))?observed.reduce((n,o)=>n+get(o),0)/observed.length:null;
    const down=machines.find(m=>m.equipmentId===z.downstreamControlEquipmentId);
    const overflowSeconds=mean(o=>o.overflow?.totalSeconds);
    signal('LENGTH','overflowSeconds',overflowSeconds,'Product overflow','Desbordamiento de producto','s');
    signal('RECOVERY','refillWithoutRecovery',mean(o=>o.guide?.refillWithoutRecovery),'Buffer refilled before inventory fell below 90%','Nueva saturación sin bajar de 90% de ocupación','episodes');
    const fullSeconds=mean(o=>o.full?.totalSeconds);
    if(Number.isFinite(fullSeconds))observedValues.fullSeconds=fullSeconds;
    signal('BACKUP_DELAY','delayReserveLoss',mean(o=>o.guide?.delayReserveLoss),'Reserve consumed during detection delay','Reserva consumida durante el retardo','episodes');
    signal('BACKUP_POSITION','coverageReserveShortfall',mean(o=>o.guide?.coverageReserveShortfall),'Reserve already insufficient at sensor coverage','Reserva insuficiente al cubrir el sensor','episodes');
    signal('BACKUP_DELAY','pulseCommands',mean(o=>o.guide?.pulseCommands),'Moving packages triggered a stop','Paso de producto activó el paro','episodes');
    signal('CLEAR_DELAY','clearWaitSeconds',mean(o=>o.guide?.clearWaitSeconds),'Clear beam with entry space during release delay','Haz libre y espacio de entrada durante el retardo de liberación','s');
    signal('TRANSFER','primeCoveredStarvedSeconds',mean(o=>o.guide?.primeCoveredStarvedSeconds),'Covered prime with downstream starvation','Prime cubierto con falta de alimentación aguas abajo','s');
    signal('PRIME','earlyEmpty',mean(o=>o.emptyWithinFiveSecondsOfFlow),'Empty after prime','Vacío después de prime','episodes');
    signal('CLEAR_DELAY','reblock',mean(o=>o.reblockedBeforeOneUnit),'Reblocked before one unit','Rebloqueo antes de una unidad','episodes');
    signal('BACKUP_POSITION','stopOverflow',mean(o=>o.backupCommandsWithOverflow),'Backup with overflow','Backup con desbordamiento','episodes');
    signal('LENGTH','full',mean(o=>o.full?.count),'Full conveyor','Conveyor lleno','episodes');
    signal('LENGTH','blocked',mean(o=>o.backupStop?.totalSeconds/60),'Blocked with backup','Bloqueo con backup','min');
    signal('LENGTH','starved',mean(o=>o.emptyFeed?.totalSeconds/60),'Starved at empty conveyor','Sin alimentación con conveyor vacío','min');
    signal('BACKUP_DELAY','pulse',Number.isFinite(pulse)&&Number.isFinite(delay)&&pulse+1e-9>=delay?pulse:(Number.isFinite(pulse)&&Number.isFinite(delay)?0:null),'Passage pulse reaches block delay','Pulso de paso alcanza el retardo de bloqueo','s');
    signal('PRIME','primeWait',down?.waitingForPrimeSeconds/60,'Waiting for prime','Espera por prime','min');
    signal('SPEED','starts',down?.repeatedStarts?down.startRampCount:(Number.isFinite(down?.startRampCount)?0:null),'Repeated downstream starts','Arranques repetidos aguas abajo','starts');
    return {signals,observedValues,observedRounds:observed.length,equipmentId:z.ownerEquipmentId,name:e?.name||z.ownerEquipmentId,upstreamId:z.upstreamControlEquipmentId||null,downstreamId:z.downstreamControlEquipmentId||null,
      counterBasis:meanAvailable?'REPLICATION_MEAN':rounds===1?'SINGLE_ROUND':'REPRESENTATIVE_ROUND',packageLengthMm:finite(packageLength),beltSpeedMmPerSecond:finite(speed),normalPulseSeconds:pulse,blockedDelaySeconds:delay,
      pulseConflict:Number.isFinite(pulse)&&Number.isFinite(delay)&&pulse+1e-9>=delay,
      primeTriggerCount:pt,primePassedUnits:pp,backupTriggerCount:bt,backupPassedUnits:bp,primeTriggersPerPass:ratio(pt,pp),backupTriggersPerPass:ratio(bt,bp),
      backupSignalPulsingSeconds:read('backupSignalPulsingSeconds'),backupSignalBlockedSeconds:read('backupSignalBlockedSeconds'),overflowUnits:read('overflowUnits')};
  });
  const recommendations=[];
  for(const machine of machines){
    const e=equipment.find(item=>item.id===machine.equipmentId);
    const assessment=equipmentReliabilityAssessment(e,config);
    const refs=e.characteristics?.reliabilityTargets||{};
    const exposure=metric(e.id,'reliabilityExposureSeconds');
    const count=machine.failureCount,seconds=machine.failureSeconds;
    const failures=count===null?null:Math.round(count*rounds);
    const mtbf=count>0&&exposure!==null?exposure/count/60:null;
    const mttr=count>0&&seconds!==null?seconds/count/60:null;
    const bf=refs.mtbfTargetMinutes>0&&mtbf!==null?mtbf/refs.mtbfTargetMinutes:null;
    const tr=refs.mttrTargetMinutes>0&&mttr!==null?mttr/refs.mttrTargetMinutes:null;
    machine.reliability={exposureHours:exposure===null?null:exposure*rounds/3600,failures,observedMtbfMinutes:mtbf,observedMttrMinutes:mttr,
      references:refs,mtbfRatio:bf,mttrRatio:tr,provisional:failures===null||failures<2,
      quadrant:bf===null||tr===null?null:bf<1?(tr>1?'REVIEW_BOTH':'IMPROVE_MTBF'):(tr>1?'IMPROVE_MTTR':'MONITOR')};
    const add=(kind,path,en,es,value,unit)=>recommendations.push({tier:'HIGH',kind,path,equipmentId:e.id,name:e.name,en,es,
      evidence:[{field:kind,en,es,value,unit}]});
    if(assessment.status!=='NOT EVALUATED'&&count>0&&seconds>0){
      if(bf===null||bf<1)add('MTBF','noiseProfile.reliability.mtbfMinutes','Investigate failure frequency','Investigar frecuencia de fallas',failures,'events');
      if(tr===null||tr>1)add('MTTR','noiseProfile.reliability.mttrMinutes','Investigate repair time','Investigar tiempo de reparación',mttr,'min');
    }
    const running=metric(e.id,'runningSeconds');
    const inlet=zones.some(z=>z.downstreamId===e.id&&z.observedValues.full>0);
    const outlet=zones.some(z=>z.upstreamId===e.id&&z.observedValues.starved>0);
    if(machine.outputCount>0&&running>0&&(inlet||outlet||running/duration>=.9)){
      add('CAPACITY','nominalRatePerSecond','Test sustained machine capacity','Probar capacidad sostenida del equipo',100*running/duration,'%');
    }
  }
  for(const zone of zones){
    if(zone.observedRounds!==rounds)continue;
    const machine=equipment.find(e=>e.id===zone.equipmentId),geometry=machine?.processData;
    const add=(tier,kind,path,fields,en,es)=>{
      const evidence=zone.signals.filter(signal=>fields.includes(signal.field));
      if(evidence.length)recommendations.push({tier,kind,path,equipmentId:zone.equipmentId,name:zone.name,evidence,en,es});
    };
    const primePath=Number.isFinite(geometry?.accumulation?.primeSensorPositionMm)?'processData.accumulation.primeSensorPositionMm':'processData.geometry.lpPrimeMm';
    add('ZERO','PRIME',primePath,['earlyEmpty','primeWait'],'Test the restart reserve at the prime sensor.','Probar la reserva de arranque ajustando la posición del prime.');
    const pulseBlocking=zone.pulseConflict&&zone.observedValues.blocked>0;
    const backupEvidence=pulseBlocking?['stopOverflow','pulse','blocked']:['stopOverflow'];
    add('ZERO','BACKUP_DELAY','processData.accumulation.blockedTimeDelaySeconds',['pulse','pulseCommands','delayReserveLoss'],'Test the backup delay against the normal package passage time.','Probar el retardo de bloqueo frente al tiempo de paso normal del producto.');
    add('ZERO','CLEAR_DELAY','processData.accumulation.clearTimeDelaySeconds',['reblock','clearWaitSeconds'],'Test the release delay after repeated reblocking.','Probar el retardo de liberación después de rebloqueos.');
    const belt=geometry?.accumulation;
    const speedPath=belt?.speedMode==='MANUAL'&&belt.conveyorSpeedMmPerSecond>0?'conveyorSpeedMmPerSecond':belt?.speedMode!=='DYNAMIC'&&(belt?.conveyorSpeedFactorPercent??geometry?.speedAndSensors?.conveyorSpeedFactorVsDischargeVelocityPercent)>0?'conveyorSpeedFactorPercent':null;
    if(speedPath)add('ZERO','SPEED','processData.accumulation.'+speedPath,['starts'],'Test the installed conveyor speed against repeated downstream starts.','Probar la velocidad del conveyor instalado por arranques repetidos aguas abajo.');
    add('ZERO','BACKUP_POSITION','processData.accumulation.backupSensorPositionMm',backupEvidence,'Test the stopping reserve at the backup sensor.','Probar la reserva de paro ajustando la posición del backup.');
    // Blocking alone also occurs at the sensor threshold with room left.
    if(zone.observedValues.overflowSeconds>0||zone.observedValues.starved>0||zone.observedValues.full>0&&zone.observedValues.blocked>0){
      add('MEDIUM','LENGTH','processData.geometry.lactMm',['full','starved','blocked','overflowSeconds'],'Test usable length where reserve ran out or a full zone also showed blocking.','Probar longitud útil donde se agotó la reserva o hubo saturación y bloqueo.');
      add('MEDIUM','BACKUP_POSITION','processData.accumulation.backupSensorPositionMm',backupEvidence,'Test backup position with the proposed extension.','Probar la posición del backup junto con la ampliación.');
    }
  }
  return {version:1,observerSchema:1,durationSeconds:duration,rounds,machines,zones,recommendations,eventChainRounds:(rows.length?rows:[result]).map(r=>r.eventChains?{...r.eventChains,history:undefined,incidents:undefined}:null),interpretation:'Repeated starts, passage pulses and propagated blocking are diagnostic indicators, not established plant failure causes.'};
}
export function scenarioIsPhysicalControl(change){
  return change?.originTier==='ZERO'&&!change.external&&!change.analysisOnly&&/\.(blockedTimeDelaySeconds|clearTimeDelaySeconds|backupSensorPositionMm|lpPrimeMm|conveyorSpeedMmPerSecond|conveyorSpeedFactorPercent|downstreamRampUpSeconds|startupTimeSeconds)$/.test(change.path||'');
}
// Build a bounded physical experiment set from validated Zero proposals.
// Additional levels are exploratory within the installed geometry. No machine
// ramp, sensor implementation or overflow logic is overridden in the engine.
export function planScenarioControlProbes(simulation,targets,{limit=12}={}){
  const diagnostic=scenarioControlDiagnostics(simulation?.results,simulation?.equipment||[]),equipment=simulation?.equipment||[];
  const pool=[],seen=new Set(),groups=new Map();
  for(const entry of targets||[]){
    const c=entry?.change||entry;
    if(!scenarioIsPhysicalControl(c)||c.disabledReason||!(c.before===null||Number.isFinite(c.before))||!Number.isFinite(c.after)||c.before===c.after)continue;
    const id=c.packageId||c.equipmentId+':'+c.path,group=groups.get(id)||{packageId:id,changes:[],priority:0};
    if(!group.changes.some(x=>x.equipmentId===c.equipmentId&&x.path===c.path))group.changes.push(c);
    group.priority=Math.max(group.priority,Number(entry.priority)||0);groups.set(id,group);
  }
  function add(changes,priority,kind,level){
    const key=JSON.stringify(changes.map(c=>[c.equipmentId,c.path,c.after]).sort());
    if(seen.has(key)||changes.some(c=>c.before===c.after||!Number.isFinite(c.after)||c.after<0))return;
    try{applyScenarioChanges(simulation,changes,{tier:'ZERO',previewOnly:true});}catch(_){return;}
    seen.add(key);pool.push({packageId:changes[0].packageId||changes[0].equipmentId+':'+changes[0].path,changes:JSON.parse(JSON.stringify(changes)),priority,kind,level});
  }
  for(const group of groups.values()){
    const c=group.changes[0],z=diagnostic?.zones.find(row=>row.equipmentId===c.equipmentId),down=diagnostic?.machines.find(row=>row.equipmentId===z?.downstreamId),up=diagnostic?.machines.find(row=>row.equipmentId===z?.upstreamId);
    const path=c.path,delay=/TimeDelaySeconds$/.test(path),prime=/lpPrimeMm$/.test(path),backup=/backupSensorPositionMm$/.test(path),speed=/conveyorSpeed/.test(path);
    const chatter=100*Math.min(1,Math.max(z?.primeTriggersPerPass??0,z?.backupTriggersPerPass??0)),repeated=down?.repeatedStarts?40:0;
    const importance=group.priority+chatter+repeated+(z?.pulseConflict&&delay?200:0)+(Number.isFinite(up?.blockedSeconds)?20*up.blockedSeconds/(diagnostic?.durationSeconds||1):0);
    const kind=delay?'SENSOR_TIMING':prime||backup?'SENSOR_POSITION':speed?'SPEED':'RESTART_CONTROL';
    add(group.changes,importance,kind,'ENGINEERING_TARGET');
    if(group.changes.length!==1||c.packagePaths?.length>1)continue;
    const e=equipment.find(e=>e.id===c.equipmentId),length=e?.processData?.geometry?.lactMm;
    const variant=(after,bonus,level)=>add([{...c,after:Number(after.toFixed(4))}],importance+bonus,kind,level);
    if(path.endsWith('blockedTimeDelaySeconds')&&z?.pulseConflict&&z.normalPulseSeconds>0){
      variant(Math.ceil((z.normalPulseSeconds+.05)*100)/100,15,'JUST_ABOVE_NORMAL_PULSE');
      variant(Math.ceil((z.normalPulseSeconds+.30)*10)/10,10,'PULSE_MARGIN');
    }
    if(prime&&Number.isFinite(c.before)&&c.before>0&&Number.isFinite(length)){
      variant(Math.min(length,c.before*1.5),repeated?8:-20,'LARGER_PRIME_RESERVE');
      variant(Math.max(0,c.before*.25),repeated?6:-25,'SMALLER_PRIME_RESERVE');
    }
    if(backup&&Number.isFinite(c.before)&&c.before>=0)variant((c.before+c.after)/2,-5,'INTERMEDIATE_BACKUP_POSITION');
    // Delays and speeds also interact with the normal passage time. Keep the
    // existing engineering target plus a conservative intermediate speed.
    if(speed&&Number.isFinite(c.before)&&c.before>0)variant((c.before+c.after)/2,-35,'INTERMEDIATE_SPEED');
  }
  pool.sort((a,b)=>b.priority-a.priority||a.packageId.localeCompare(b.packageId)||a.level.localeCompare(b.level));
  const chosen=[],used=new Set(),budget=Math.max(0,Math.min(16,Math.floor(limit)));
  // First test the engineering proposal at each implicated field; use the
  // remaining budget for extra levels at the highest-risk controls.
  for(const p of pool.filter(x=>x.level==='ENGINEERING_TARGET')){
    if(chosen.length>=budget)break;chosen.push(p);used.add(p);
  }
  for(const p of pool){if(chosen.length>=budget)break;if(!used.has(p)){chosen.push(p);used.add(p);}}
  chosen.sort((a,b)=>b.priority-a.priority||a.packageId.localeCompare(b.packageId));
  return {policy:'PHYSICAL_CONTROL_PROBES_V1',diagnostic,probes:chosen,eligibleProbes:pool.length,omittedProbes:pool.length-chosen.length};
}
// Compare levels only within one matched physical experiment. Prefer fewer
// warning conditions, then throughput and minimal movement for near ties.
export function rankScenarioPhysicalPackages(observations,baseline){
  const groups=new Map(),threshold=Math.max(.001,Math.abs(baseline?.throughput||0)*.001);
  for(const row of observations||[]){
    const value=row?.result;
    if(!value||value.scenarioFidelity!==baseline?.scenarioFidelity||value.durationSeconds!==baseline.durationSeconds||scenarioComparisonEvidenceIssue(baseline,value))continue;
    const bseeds=new Set(baseline.roundMetrics.map(r=>r.seed));
    if(value.roundMetrics.length!==bseeds.size||value.roundMetrics.some(r=>!bseeds.has(r.seed)))continue;
    const id=row.packageId||row.changes[0]?.packageId||row.changes[0]?.equipmentId+':'+row.changes[0]?.path;
    const gain=value.throughput-baseline.throughput,warningCount=value.warnings?.length||0,positive=gain>threshold&&value.oee>=baseline.oee-1e-9;
    const item={...row,packageId:id,gain,warningCount,positive};
    const old=groups.get(id);
    if(!old||Number(item.positive)>Number(old.positive)||item.positive===old.positive&&(item.warningCount<old.warningCount||item.warningCount===old.warningCount&&item.gain>old.gain+1e-9))groups.set(id,item);
  }
  const sorted=[...groups.values()].sort((a,b)=>Number(b.positive)-Number(a.positive)||a.warningCount-b.warningCount||b.gain-a.gain||b.priority-a.priority||a.packageId.localeCompare(b.packageId));
  const positive=sorted.filter(r=>r.positive);
  // No positive isolated result is not proof of no interaction. Preserve at
  // most one precautionary package of each mechanism when necessary.
  const chosen=positive.length?positive:sorted.slice(0,3);
  return {ranked:sorted,targets:chosen.flatMap((r,i)=>r.changes.map(change=>({change,priority:100000-i*1000+Math.max(0,Math.min(999,r.gain||0))}))),threshold,interpretation:'Ranked matched physical isolated levels. Effects are conditional, not additive; factorial design tests interactions.'};
}

// Current experimental scope. Do not expand atomic packages or change
// reliability, machine capacity, length, ramps, or the physical engine.
export const ZERO_FLOW_PATHS=Object.freeze([
  'processData.accumulation.blockedTimeDelaySeconds',
  'processData.accumulation.clearTimeDelaySeconds',
  'processData.accumulation.backupSensorPositionMm',
  'processData.accumulation.primeSensorPositionMm',
  'processData.geometry.lpPrimeMm',
  'processData.accumulation.conveyorSpeedMmPerSecond',
  'processData.accumulation.conveyorSpeedFactorPercent'
]);
export function zeroFlowChangeAllowed(change,equipment){
  return !!change&&ZERO_FLOW_PATHS.includes(change.path)&&(!change.originTier||change.originTier==='ZERO')&&!change.external&&!change.analysisOnly&&!change.packageId&&!change.packagePaths&&!change.replacementMaximumBpm&&(!change.interventionType||change.interventionType==='OPERATIONAL')&&(!equipment||equipment.some(e=>e.id===change.equipmentId&&e.type==='CONVEYOR'));
}
const zeroFlowKey=c=>c.equipmentId+':'+c.path;
const zeroFlowRead=(e,path)=>path.split('.').reduce((o,k)=>o?.[k],e)??null;
const zeroFlowRound=x=>Number(x.toPrecision(10));
export function planZeroFlowOFAT(simulation,{limit=30,levelScale=1,recommendations}={}){
  const equipment=simulation.equipment||[],run=simulation.dynamicConfig||{},product=run.productCatalog?.find(p=>p.id===(run.initialFormatId??run.initialProductId)),projected=projectMachineDesign(equipment,run),resolved=product?applyProductProfile(projected,product):projected;
  const diagnostic=scenarioControlDiagnostics(simulation.results,equipment),groups=[],omitted=[];
  const byId=id=>diagnostic?.machines.find(m=>m.equipmentId===id);
  const positive=x=>Number.isFinite(x)&&x>0;
  for(let i=0;i<equipment.length;i++){
    const e=equipment[i];if(e.type!=='CONVEYOR')continue;
    const d=resolveAccumulationZoneDefinition(resolved,i).definition,a=e.processData?.accumulation||{},g=e.processData?.geometry||{},profile=product?.equipment?.[e.id]||{};
    if(!d||!positive(d.usableLengthMm)||!positive(d.productLengthMm)||!positive(d.conveyorSpeedMmPerSecond)){omitted.push({equipmentId:e.id,reason:'MISSING_EFFECTIVE_GEOMETRY'});continue;}
    if(a.speedMode==='DYNAMIC'||run.dynamicLineBalancingEnabled===true&&e.processData?.dynamicLineBalancing?.enabled===true){omitted.push({equipmentId:e.id,reason:'DYNAMIC_CONTROLS_NOT_IN_SCOPE'});continue;}
    const z=diagnostic?.zones.find(x=>x.equipmentId===e.id),down=byId(z?.downstreamId),up=byId(z?.upstreamId);
    const risk=(down?.repeatedStarts?30:0)+(z?.pulseConflict?25:0)+Math.min(30,100*((down?.waitingForPrimeSeconds||0)+(up?.blockedSeconds||0))/(diagnostic?.durationSeconds||1));
    const basePath='processData.accumulation.',L=d.usableLengthMm,pack=d.productLengthMm,pulse=pack/d.conveyorSpeedMmPerSecond,prime=d.primeSensorPositionMm,backup=d.backupSensorPositionMm;
    function add(path,kind,levels,priority,baselineEffective){
      if(recommendations&&!recommendations.some(r=>r.equipmentId===e.id&&r.path===path))return;
      // Interpolate inside the existing physical envelope, then validate the effective setting.
      if(levelScale>0&&levelScale<1&&Number.isFinite(baselineEffective)){
        levels=levels.map(value=>baselineEffective+(value-baselineEffective)*levelScale);
      }
      const before=zeroFlowRead(e,path),rule=SCENARIO_FIELDS[path],values=[...new Set(levels.filter(Number.isFinite).map(zeroFlowRound).map(value=>path==='processData.geometry.lpPrimeMm'&&e.characteristics?.plantLimits?.[basePath+'primeSensorPositionMm']?L-scenarioPlantValue(e,basePath+'primeSensorPositionMm',L-value):scenarioPlantValue(e,path,value)))].filter(v=>v!==before&&v!==baselineEffective&&v>=rule[0]&&v<=rule[1]);
      const candidates=[];
      // Put the physically indicated direction first when the budget is tight.
      if((kind==='CLEAR_DELAY'&&z?.signals?.some(s=>s.field==='reblock'))||(kind==='BACKUP_POSITION'&&(z?.pulseConflict||z?.signals?.some(s=>s.field==='stopOverflow'))||kind==='BACKUP_DELAY'&&z?.pulseConflict||kind==='SPEED'&&down?.repeatedStarts)){
        values.sort((x,y)=>Number(y>baselineEffective)-Number(x>baselineEffective));
      }
      for(const after of values){
        const change={equipmentId:e.id,path,before,after,unit:rule[2],originTier:'ZERO'};
        try{
          const candidate=applyScenarioChanges(simulation,[change],{tier:'ZERO',previewOnly:true}),projectedCandidate=projectMachineDesign(candidate.equipment,run),ce=product?applyProductProfile(projectedCandidate,product):projectedCandidate,cd=resolveAccumulationZoneDefinition(ce,i).definition;
          const physicalField=kind==='PRIME'?'primeSensorPositionMm':kind==='SPEED'?'conveyorSpeedMmPerSecond':path.split('.').at(-1);
          if(!Number.isFinite(cd?.[physicalField])||Math.abs(cd[physicalField]-d[physicalField])<=1e-8)throw Error('NO_EFFECTIVE_PHYSICAL_CHANGE');
          if(kind==='PRIME'&&Math.max(1,Math.ceil((cd.usableLengthMm-cd.primeSensorPositionMm)/pack))===Math.max(1,Math.ceil((L-prime)/pack)))throw Error('SAME_PRIME_QUEUE_LEVEL');
          candidates.push(change);
        }catch(error){omitted.push({equipmentId:e.id,path,after,reason:error.message});}
      }
      const signals=(z?.signals||[]).filter(s=>s.kind===kind);
      const observedPriority=signals.some(s=>['earlyEmpty','reblock','stopOverflow'].includes(s.field))?75:0;
      if(candidates.length)groups.push({id:zeroFlowKey(candidates[0]),equipmentId:e.id,kind,signals,priority:risk+priority+observedPriority,before,baselineEffective,levels:candidates});
      else omitted.push({equipmentId:e.id,path,reason:'NO_VALID_ALTERNATIVE'});
    }
    const block=a.blockedTimeDelaySeconds??e.processData?.speedAndSensors?.blockedTimeDelaySeconds??d.blockedTimeDelaySeconds;
    if(Number.isFinite(block))add(basePath+'blockedTimeDelaySeconds','BACKUP_DELAY',[Math.max(0,block*.75),Math.max(block*1.25,pulse+.05),Math.max(block*1.6,pulse+.2),Math.max(block*2,pulse+.35)],z?.pulseConflict?45:20,block);
    const clear=a.clearTimeDelaySeconds??e.processData?.speedAndSensors?.clearTimeDelaySeconds??d.clearTimeDelaySeconds;
    if(Number.isFinite(clear))add(basePath+'clearTimeDelaySeconds','CLEAR_DELAY',[Math.max(0,clear*.5),clear>0?clear*1.5:.15,clear>0?clear*2:.3],5,clear);
    // Reserve is discrete in the current physical engine: sample distinct
    // queue-count levels, not several indistinguishable positions.
    if(Number.isFinite(prime)){
      const reserve=L-prime,count=Math.max(1,Math.ceil(reserve/pack)),maxReserve=Math.max(0,Math.min(L-(Number.isFinite(backup)?backup:0),L));
      const reserveFor=n=>Math.max(0,Math.min(maxReserve,(n-.25)*pack));
      const counts=z?.signals?.some(s=>s.field==='earlyEmpty')?[count+1,count+2,Math.max(1,count-1),1]:[Math.max(1,count-1),count+1,1,count+2];
      const targets=counts.map(reserveFor).filter(v=>Math.max(1,Math.ceil(v/pack))!==count);
      if(Number.isFinite(a.primeSensorPositionMm))add(basePath+'primeSensorPositionMm','PRIME',targets.map(v=>L-v),down?.repeatedStarts?50:30,prime);
      else add('processData.geometry.lpPrimeMm','PRIME',targets,down?.repeatedStarts?50:30,reserve);
    }else omitted.push({equipmentId:e.id,path:'processData.geometry.lpPrimeMm',reason:'PRIME_POSITION_UNAVAILABLE'});
    if(Number.isFinite(backup)&&Number.isFinite(prime)&&!positive(a.manualLbaMm)){
      const hi=Math.min(prime,Number.isFinite(a.backupRestartPositionMm)?a.backupRestartPositionMm:prime);
      const step=Math.max(pack,Math.min(L*.05,1000));
      add(basePath+'backupSensorPositionMm','BACKUP_POSITION',[Math.max(0,backup-step),Math.min(hi,backup+step),Math.max(0,backup-2*step),Math.min(hi,backup+2*step)],15,backup);
    }else omitted.push({equipmentId:e.id,path:basePath+'backupSensorPositionMm',reason:'LINKED_OR_UNAVAILABLE_BACKUP'});
    // Do not change speed policy or overwrite a format-specific override.
    if(profile.speedMmPerSecond!==undefined||a.targetPopulationPercent!==undefined||a.targetOverspeedPercent!==undefined){omitted.push({equipmentId:e.id,reason:'FORMAT_OR_TARGET_SPEED_OVERRIDE'});}
    else if(a.speedMode==='MANUAL'&&positive(a.conveyorSpeedMmPerSecond)){
      const speed=a.conveyorSpeedMmPerSecond;
      add(basePath+'conveyorSpeedMmPerSecond','SPEED',[speed*.9,speed*1.1,speed*.8,speed*1.2],25,speed);
    }else if(!['MANUAL','DYNAMIC'].includes(a.speedMode)&&positive(a.conveyorSpeedFactorPercent??e.processData?.speedAndSensors?.conveyorSpeedFactorVsDischargeVelocityPercent)){
      const speed=a.conveyorSpeedFactorPercent??e.processData?.speedAndSensors?.conveyorSpeedFactorVsDischargeVelocityPercent;
      add(basePath+'conveyorSpeedFactorPercent','SPEED',[speed*.9,speed*1.1,speed*.8,speed*1.2],25,speed);
    }else omitted.push({equipmentId:e.id,reason:'NO_ADJUSTABLE_SPEED_BASELINE'});
  }
  groups.sort((a,b)=>b.priority-a.priority||a.id.localeCompare(b.id));
  // Breadth first: cover each eligible field before allocating extra levels.
  // Alternate different sites at equal depth; make budget omissions explicit.
  const probes=[],budget=Math.max(0,Math.min(36,Math.floor(limit)));
  for(let depth=0;depth<4;depth++)for(const g of groups){if(probes.length>=budget)break;const change=g.levels[depth];if(change)probes.push({factorId:g.id,packageId:g.id,kind:g.kind,priority:g.priority,level:change.after,changes:[change]});}
  return {policy:'ZERO_OFAT_V1',diagnostic,groups,probes,eligibleProbes:groups.reduce((sum,g)=>sum+g.levels.length,0),omittedProbes:groups.reduce((sum,g)=>sum+g.levels.length,0)-probes.length,omitted,interpretation:'One field per run; all other inputs frozen. Numeric ranges are exploratory, not verified installation limits.'};
}
export function selectZeroFlowFactors(plan,observations,baseline,limit=3){
  const valid=observations.filter(o=>o.result&&Number.isFinite(o.result.overflowUnits)&&o.changes?.length===1&&PHYSICAL_SCENARIO_FIDELITIES.has(o.result.scenarioFidelity)&&!scenarioComparisonEvidenceIssue(baseline,o.result)&&o.result.roundMetrics.every(r=>baseline.roundMetrics.some(b=>b.seed===r.seed))&&o.result.roundMetrics.length===baseline.roundMetrics.length);
  const ranked=[];
  for(const g of plan.groups){
    const rows=valid.filter(r=>r.factorId===g.id);
    if(!rows.length)continue;
    const cells=[...rows.map(r=>({value:r.changes[0].after,metrics:r.result})),...(Number.isFinite(g.before)?[{value:g.before,metrics:baseline}]:[])];
    if(cells.length<2)continue;
    const better=(a,b)=>Number((a.metrics.overflowUnits??Infinity)>0)-Number((b.metrics.overflowUnits??Infinity)>0)||a.metrics.overflowUnits-b.metrics.overflowUnits||b.metrics.throughput-a.metrics.throughput;
    cells.sort(better);
    const winner=cells[0],other=cells.filter(x=>x.value!==winner.value).sort((a,b)=>Math.abs(b.metrics.throughput-winner.metrics.throughput)-Math.abs(a.metrics.throughput-winner.metrics.throughput)||better(a,b))[0];
    if(!other)continue;
    const gain=winner.metrics.throughput-baseline.throughput,sensitivity=Math.max(...cells.map(c=>Math.abs(c.metrics.throughput-baseline.throughput)));
    const sample=g.levels[0],factor={equipmentId:sample.equipmentId,path:sample.path,before:sample.before,low:Math.min(winner.value,other.value),high:Math.max(winner.value,other.value),unit:sample.unit,originTier:'ZERO'};
    ranked.push({factor,kind:g.kind,id:g.id,priority:g.priority,gain,sensitivity,bestOverflow:winner.metrics.overflowUnits,levels:cells.map(c=>({value:c.value,throughput:c.metrics.throughput,overflow:c.metrics.overflowUnits}))});
  }
  ranked.sort((a,b)=>b.gain-a.gain||b.sensitivity-a.sensitivity||b.priority-a.priority||a.id.localeCompare(b.id));
  const chosen=[];if(ranked.length)chosen.push(ranked[0]);
  // Protect an interaction hypothesis: timing with belt speed or Prime,
  // preferably in the same zone. No minimum isolated gain filter.
  if(chosen.length&&limit>1){const first=chosen[0],interaction=ranked.find(r=>r!==first&&r.kind!==first.kind&&r.factor.equipmentId===first.factor.equipmentId&&['PRIME','SPEED','BACKUP_DELAY'].includes(r.kind))||ranked.find(r=>r!==first&&r.kind!==first.kind);if(interaction)chosen.push(interaction);}
  for(const r of ranked){if(chosen.length>=limit)break;if(!chosen.includes(r))chosen.push(r);}
  return {ranked,selected:chosen,factors:chosen.map(r=>r.factor),interpretation:'Measured OFAT gains and diversity; a weak isolated response is not proof of no interaction.'};
}
export function zeroFlowDesign(factors){
  if(!factors.length||factors.length>3||factors.some(f=>!zeroFlowChangeAllowed(f)||!Number.isFinite(f.low)||!Number.isFinite(f.high)||!(f.low<f.high)))throw Error('SCENARIO_ZERO_INVALID_FACTORS');
  return {type:'FULL_FACTORIAL_TWO_LEVEL',factors,designPoints:Array.from({length:2**factors.length},(_,index)=>{
    const levels=factors.map((_,i)=>(index>>i)&1?1:-1);
    return {index,levels,changes:factors.map((f,i)=>({equipmentId:f.equipmentId,path:f.path,before:f.before,after:levels[i]===1?f.high:f.low,unit:f.unit,originTier:'ZERO'})).filter(c=>c.before!==c.after)};
  })};
}
export function zeroFlowRefinement(factors,changes){
  const out=[],keys=new Set(),add=proposal=>{const key=JSON.stringify(proposal.map(c=>[c.equipmentId,c.path,c.after]).sort());if(!keys.has(key)){keys.add(key);out.push(proposal);}};
  for(const f of factors){
    const current=changes.find(c=>zeroFlowKey(c)===zeroFlowKey(f))?.after??f.before;
    const rest=changes.filter(c=>zeroFlowKey(c)!==zeroFlowKey(f));
    for(const v of [zeroFlowRound((f.low+f.high)/2),f.before]){
      if(v===current||!Number.isFinite(v))continue;
      add(v===f.before?rest:rest.concat({equipmentId:f.equipmentId,path:f.path,before:f.before,after:v,unit:f.unit,originTier:'ZERO'}));
    }
  }
  return out.slice(0,6);
}
