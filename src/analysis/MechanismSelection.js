const mechanismSelectionRoleOrder={ORIGIN:0,DIRECT_CONTROL:1,PROPAGATION_MITIGATION:2,DISCRIMINATION:3};
const mechanismSelectionPositive=value=>Number.isFinite(value)&&value>0?value:0;
const mechanismSelectionField=change=>JSON.stringify([change.equipmentId,change.path]);
const mechanismSelectionMatches=group=>Array.isArray(group.mechanismMatches)?group.mechanismMatches:[];
const mechanismSelectionKnownMatch=match=>match.needsDiscrimination!==true&&match.role!=='DISCRIMINATION'&&Object.hasOwn(mechanismSelectionRoleOrder,match.role);
function mechanismSelectionIdentity(group){
  return JSON.stringify((group.changes||[]).map(c=>[c.equipmentId,c.path,c.after,c.interventionType||null,c.replacementMaximumBpm??null,c.targetId||c.packageId||null,c.analysisOnly===true]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
}
function mechanismSelectionKnownChain(chain){
  return !!chain.equipmentId&&!['CONCURRENT','UNRESOLVED','QUALITY','RECOVERY','MECHANISM'].includes(chain.role)&&!['COMPETING_ORIGINS','UNRESOLVED'].includes(chain.key);
}
function mechanismSelectionBand(group){
  if(Number.isFinite(group.selectionBand))return group.selectionBand;
  return group.lossPriority>0?0:mechanismSelectionMatches(group).some(m=>m.role==='DISCRIMINATION')?1:mechanismSelectionMatches(group).length?2:4;
}
function mechanismSelectionCompare(a,b){
  return mechanismSelectionBand(a.group)-mechanismSelectionBand(b.group)||mechanismSelectionPositive(b.group.lossPriority)-mechanismSelectionPositive(a.group.lossPriority)||b.priority-a.priority||a.key.localeCompare(b.key);
}
function mechanismSelectionConflict(a,b){
  const values=new Map(a.changes.map(c=>[mechanismSelectionField(c),c.after]));
  return b.changes.filter(c=>values.has(mechanismSelectionField(c))).map(c=>({equipmentId:c.equipmentId,path:c.path,sameValue:values.get(mechanismSelectionField(c))===c.after}));
}
function mechanismSelectionMergedMatches(a,b){
  const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
  return [...new Map([...mechanismSelectionMatches(a),...mechanismSelectionMatches(b)].map(match=>[JSON.stringify(stable(match)),match])).entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,match])=>match);
}

// Select an experimental scope, not an approved scenario. Factors remain whole
// physical packages. Coverage records which known primary relations have an
// admissible factor, never the fraction of line loss proven recoverable.
export function selectMechanismCandidateGroups(groups,plan,{maxFactors=6,maxDesignPoints}={}){
  const requested=Number.isFinite(maxFactors)?Math.max(0,Math.floor(maxFactors)):6;
  const factorBudget=Math.min(requested,Number.isFinite(maxDesignPoints)?Math.max(0,Math.floor(maxDesignPoints)-1):requested);
  const available=plan?.causalComplete===true&&Array.isArray(plan.chains);
  const primary=available?plan.chains.filter(c=>c.primary&&mechanismSelectionPositive(c.seconds)).slice().sort((a,b)=>b.seconds-a.seconds||String(a.key).localeCompare(String(b.key))):[];
  const known=primary.filter(mechanismSelectionKnownChain),unresolved=primary.filter(c=>!mechanismSelectionKnownChain(c));
  const deferred=[],entries=[],unique=new Map();
  for(const group of groups||[]){
    if(group?.enabled===false||group?.experimentEligible===false||!Array.isArray(group?.changes)||!group.changes.length){deferred.push({group,reason:group?.enabled===false?'DISABLED':'NO_ADMISSIBLE_FACTOR'});continue;}
    if(group.changes.some(c=>!c.equipmentId||!c.path||!Number.isFinite(c.after))){deferred.push({group,reason:'INVALID_FACTOR'});continue;}
    const entry={group,key:mechanismSelectionIdentity(group),priority:mechanismSelectionPositive(group.priority)};
    const previous=unique.get(entry.key);
    if(!previous){unique.set(entry.key,entry);entries.push(entry);}
    else{
      const representative=mechanismSelectionCompare(entry,previous)<0?entry:previous;
      const merged={...representative,group:{...representative.group,mechanismMatches:mechanismSelectionMergedMatches(previous.group,group),selectionBand:Math.min(mechanismSelectionBand(previous.group),mechanismSelectionBand(group)),lossPriority:Math.max(mechanismSelectionPositive(previous.group.lossPriority),mechanismSelectionPositive(group.lossPriority))}};
      entries.splice(entries.indexOf(previous),1,merged);unique.set(entry.key,merged);deferred.push({group:representative===entry?previous.group:group,reason:'DUPLICATE_PHYSICAL_PACKAGE'});
    }
  }
  entries.sort(mechanismSelectionCompare);
  const selected=[],chosen=new Set(),selectionReasons=new Map();
  const matching=(entry,key)=>mechanismSelectionMatches(entry.group).filter(m=>m.relationKey===key&&mechanismSelectionKnownMatch(m));
  const isCovered=key=>selected.some(entry=>matching(entry,key).length);
  function select(entry,reason){if(!entry||chosen.has(entry.key)||selected.length>=factorBudget)return false;selected.push(entry);chosen.add(entry.key);selectionReasons.set(entry.key,reason);return true;}
  function bestMatch(entry,key){return matching(entry,key).slice().sort((a,b)=>(mechanismSelectionRoleOrder[a.role]??4)-(mechanismSelectionRoleOrder[b.role]??4)||mechanismSelectionPositive(b.prioritySeconds)-mechanismSelectionPositive(a.prioritySeconds))[0];}

  // Reserve one admissible experiment factor for every known leading relation
  // before a high-ranked conveyor can fill the budget with several settings.
  for(const chain of known){
    if(isCovered(chain.key))continue;
    const candidates=entries.filter(e=>!chosen.has(e.key)&&matching(e,chain.key).length).sort((a,b)=>{
      const x=bestMatch(a,chain.key),y=bestMatch(b,chain.key);
      return (mechanismSelectionRoleOrder[x.role]??4)-(mechanismSelectionRoleOrder[y.role]??4)||mechanismSelectionCompare(a,b)||mechanismSelectionPositive(y.prioritySeconds)-mechanismSelectionPositive(x.prioritySeconds);
    });
    select(candidates[0],'PRIMARY_RELATION');
  }

  // Add at most one complementary actuator per leading relation in this pass.
  // Shared paths are alternatives, not a usable interaction pair. Their joint
  // feasibility is left to the design's physical combination validator.
  for(const chain of known){
    if(selected.length>=factorBudget)break;
    const related=selected.filter(e=>matching(e,chain.key).length);
    if(!related.length||related.some((a,i)=>related.slice(i+1).some(b=>!mechanismSelectionConflict(a.group,b.group).length)))continue;
    const complements=entries.filter(e=>!chosen.has(e.key)&&matching(e,chain.key).length&&related.some(s=>!mechanismSelectionConflict(s.group,e.group).length));
    complements.sort((a,b)=>{
      const aa=bestMatch(a,chain.key),bb=bestMatch(b,chain.key);
      const complementRank=m=>m.role==='PROPAGATION_MITIGATION'||m.role==='DIRECT_CONTROL'?0:1;
      return complementRank(aa)-complementRank(bb)||mechanismSelectionCompare(a,b);
    });
    select(complements[0],'LINKED_INTERACTION');
  }

  // Discrimination and secondary evidence remain candidates. Avoid spending
  // remaining slots on several target values of the same actuator until other
  // actuators and mechanisms have had a chance to enter the experiment.
  for(const allowAlternative of [false,true])for(const entry of entries){
    if(selected.length>=factorBudget)break;
    if(chosen.has(entry.key))continue;
    const sameActuator=selected.some(s=>s.group.changes.length===entry.group.changes.length&&s.group.changes.every(c=>entry.group.changes.some(d=>mechanismSelectionField(c)===mechanismSelectionField(d))));
    if(sameActuator&&!allowAlternative)continue;
    select(entry,mechanismSelectionBand(entry.group)===1?'DISCRIMINATION':'SECONDARY_EVIDENCE');
  }

  const coveredRelations=known.filter(c=>isCovered(c.key)).map(c=>c.key);
  const uncoveredRelations=known.filter(c=>!isCovered(c.key)).map(c=>c.key);
  const hypothesis=(entry,key)=>mechanismSelectionMatches(entry.group).some(m=>m.relationKey===key&&(m.needsDiscrimination===true||m.role==='DISCRIMINATION'));
  const discriminationOnlyRelations=uncoveredRelations.filter(key=>!entries.some(e=>matching(e,key).length)&&entries.some(e=>hypothesis(e,key)));
  const noFactorRelations=uncoveredRelations.filter(key=>!discriminationOnlyRelations.includes(key)&&!entries.some(e=>matching(e,key).length));
  const budgetRelations=uncoveredRelations.filter(key=>!noFactorRelations.includes(key)&&!discriminationOnlyRelations.includes(key));
  const discriminationRelations=primary.filter(c=>selected.some(e=>hypothesis(e,c.key))).map(c=>c.key);
  for(const entry of entries)if(!chosen.has(entry.key))deferred.push({group:entry.group,reason:'FACTOR_BUDGET'});
  const conflicts=[];
  selected.forEach((a,i)=>selected.slice(i+1).forEach((b,j)=>{const fields=mechanismSelectionConflict(a.group,b.group);if(fields.length)conflicts.push({groupIndices:[i,i+j+1],fields,interpretation:'Alternative packages share actuators; combination feasibility must be checked by the experimental design.'});}));
  const coveredReferenceSeconds=known.filter(c=>coveredRelations.includes(c.key)).reduce((sum,c)=>sum+c.seconds,0);
  const totalPrimaryReferenceSeconds=known.reduce((sum,c)=>sum+c.seconds,0);
  const reason=!available?'CAUSAL_EVIDENCE_UNAVAILABLE':budgetRelations.length?'FACTOR_BUDGET':noFactorRelations.length?'NO_ADMISSIBLE_FACTOR':discriminationOnlyRelations.length?'DISCRIMINATION_REQUIRED':unresolved.length?'UNRESOLVED_CAUSES_RETAINED':'KNOWN_PRIMARY_RELATIONS_COVERED';
  return {policy:'MECHANISM_COVERAGE_SELECTION_V1',groups:selected.map(e=>e.group),selections:selected.map((e,i)=>({index:i,reason:selectionReasons.get(e.key),relationKeys:mechanismSelectionMatches(e.group).map(m=>m.relationKey)})),conflicts,deferred,
    coverage:{available,target:plan?.coverage??.8,factorBudget,maxDesignPoints:Number.isFinite(maxDesignPoints)?maxDesignPoints:null,expectedRelations:known.map(c=>c.key),coveredRelations,uncoveredRelations,noFactorRelations,budgetRelations,discriminationOnlyRelations,unresolvedRelations:unresolved.map(c=>c.key),discriminationRelations,coveredReferenceSeconds,totalPrimaryReferenceSeconds,unresolvedReferenceSeconds:unresolved.reduce((sum,c)=>sum+c.seconds,0),selectedReferenceShare:available&&plan.totalSeconds>0?coveredReferenceSeconds/plan.totalSeconds:null,knownComplete:available&&!uncoveredRelations.length,complete:available&&!uncoveredRelations.length&&!unresolved.length,reason,
      interpretation:'Coverage means that a known primary loss relation has an admissible experimental factor. It is not demonstrated recoverable loss, an approved action set, a causality proof, or a guarantee that the resulting design estimates every interaction. Concurrent and unresolved losses receive no fictitious unique cause.'}};
}
