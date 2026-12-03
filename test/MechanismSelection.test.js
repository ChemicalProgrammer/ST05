import test from 'node:test';import assert from 'node:assert/strict';
import {selectMechanismCandidateGroups} from '../src/analysis/MechanismSelection.js';
const match=(relationKey,role='ORIGIN',prioritySeconds=100)=>({relationKey,role,prioritySeconds});
const change=(equipmentId,path='timer',after=2)=>({equipmentId,path,before:1,after});
const group=(id,matches,{tier='HIGH',path='target',priority=100,after=2,band=0}={})=>({id,tier,changes:[change(id,path,after)],lossPriority:priority,selectionBand:band,mechanismMatches:matches});
const plan=(chains)=>({causalComplete:true,coverage:.8,totalSeconds:chains.reduce((sum,c)=>sum+c.seconds,0),chains:chains.map(c=>({role:'TRIGGER',equipmentId:c.key,primary:true,...c}))});

test('three Zero controls on one conveyor cannot displace the leading known causes, irrespective of CAPEX quota or array order',()=>{
 const p=plan([{key:'unscrambler',seconds:208},{key:'packer',seconds:66},{key:'filler',seconds:59},{key:'prime',seconds:42}]);
 const controls=['prime','clear','backup'].map(path=>group('belt',[match('unscrambler','PROPAGATION_MITIGATION',208)],{tier:'ZERO',path,priority:10000}));
 const origin=[group('unscrambler',[match('unscrambler')]),group('packer',[match('packer')]),group('filler',[match('filler')]),group('prime',[match('prime','DIRECT_CONTROL')],{tier:'ZERO'})];
 const palletizer=group('palletizer',[],{priority:0,band:3});
 const input=[...controls,palletizer,...origin],before=JSON.stringify(input),out=selectMechanismCandidateGroups(input,p,{maxFactors:4});
 assert.deepEqual(out.groups.map(g=>g.id),['unscrambler','packer','filler','prime']);assert(out.coverage.complete);assert.equal(out.coverage.coveredReferenceSeconds,375);assert(!out.groups.includes(palletizer));assert.equal(JSON.stringify(input),before);
 assert.deepEqual(selectMechanismCandidateGroups(input.slice().reverse(),p,{maxFactors:4}).groups.map(g=>g.id),out.groups.map(g=>g.id));
});
test('once primary coverage is reserved, linked controls enter as whole complementary factors',()=>{
 const p=plan([{key:'A',seconds:200},{key:'B',seconds:100}]);
 const a=group('A',[match('A')]),b=group('B',[match('B')]);
 a.changes.push(change('A','mtbf'),change('A','mttr'));
 const length=group('belt',[match('A','PROPAGATION_MITIGATION')],{tier:'MEDIUM',path:'length',priority:150});
 const timer=group('timer',[match('B','DIRECT_CONTROL')],{tier:'ZERO',path:'clear',priority:10});
 const out=selectMechanismCandidateGroups([length,timer,a,b],p,{maxFactors:4});
 assert.deepEqual(out.groups,[a,b,length,timer]);assert.equal(out.groups[0].changes.length,3);assert.equal(out.selections[2].reason,'LINKED_INTERACTION');assert(out.coverage.complete);
});
test('insufficient budget is explicit and cannot claim full primary coverage',()=>{
 const p=plan([{key:'A',seconds:200},{key:'B',seconds:100},{key:'C',seconds:50}]);
 const out=selectMechanismCandidateGroups(['A','B','C'].map(id=>group(id,[match(id)])),p,{maxFactors:2});
 assert.deepEqual(out.coverage.coveredRelations,['A','B']);assert.deepEqual(out.coverage.uncoveredRelations,['C']);assert.deepEqual(out.coverage.budgetRelations,['C']);assert(!out.coverage.complete);assert.equal(out.coverage.reason,'FACTOR_BUDGET');assert.equal(out.deferred[0].reason,'FACTOR_BUDGET');
 const zero=selectMechanismCandidateGroups([group('A',[match('A')])],p,{maxFactors:0});assert.equal(zero.groups.length,0);
 const bounded=selectMechanismCandidateGroups(['A','B','C'].map(id=>group(id,[match(id)])),p,{maxFactors:6,maxDesignPoints:3});assert.equal(bounded.groups.length,2);
});
test('concurrent evidence can request discrimination but never adds all ambiguous seconds to causal coverage',()=>{
 const p=plan([{key:'A',seconds:100},{key:'COMPETING_ORIGINS',equipmentId:null,role:'CONCURRENT',seconds:50}]);
 const a=group('A',[match('A'),match('COMPETING_ORIGINS','DISCRIMINATION')]);
 const out=selectMechanismCandidateGroups([a],p);
 assert.equal(out.coverage.coveredReferenceSeconds,100);assert.equal(out.coverage.unresolvedReferenceSeconds,50);assert.deepEqual(out.coverage.discriminationRelations,['COMPETING_ORIGINS']);assert.equal(out.coverage.selectedReferenceShare,2/3);assert(out.coverage.knownComplete);assert(!out.coverage.complete);assert.equal(out.coverage.reason,'UNRESOLVED_CAUSES_RETAINED');
});
test('same actuator alternatives do not crowd out distinct mechanisms and retain conflict metadata',()=>{
 const p=plan([{key:'A',seconds:100}]);
 const a=group('A',[match('A')],{path:'timer',priority:100});
 const alternate=group('A',[match('A')],{path:'timer',after:3,priority:90});
 const independent=group('B',[match('A','PROPAGATION_MITIGATION')],{path:'length',priority:20});
 const out=selectMechanismCandidateGroups([a,alternate,independent],p,{maxFactors:3});
 assert.deepEqual(out.groups,[a,independent,alternate]);assert.equal(out.conflicts.length,1);assert.deepEqual(out.conflicts[0].groupIndices,[0,2]);assert.equal(out.conflicts[0].fields[0].sameValue,false);
});
test('duplicates and inadmissible packages are deferred without splitting categorical packages',()=>{
 const p=plan([{key:'A',seconds:100}]),a=group('A',[match('A')]);a.changes.push(change('A','mtbf'));
 const duplicate={...a,changes:a.changes.slice().reverse()},blocked={...group('B',[match('A')]),experimentEligible:false};
 const out=selectMechanismCandidateGroups([duplicate,blocked,a],p,{maxFactors:3});assert.equal(out.groups.length,1);assert.equal(out.groups[0].changes.length,2);assert(out.deferred.some(d=>d.reason==='DUPLICATE_PHYSICAL_PACKAGE'));assert(out.deferred.some(d=>d.reason==='NO_ADMISSIBLE_FACTOR'));
});
test('duplicate physical factors preserve the union of causal evidence instead of dropping coverage according to input order',()=>{
 const p=plan([{key:'R1',seconds:100},{key:'R2',seconds:50}]),a=group('A',[match('R1')]),b=group('A',[match('R2')]);
 const out=selectMechanismCandidateGroups([a,b],p,{maxFactors:1}),reversed=selectMechanismCandidateGroups([b,a],p,{maxFactors:1});
 assert(out.coverage.complete);assert.deepEqual(out.coverage.coveredRelations,['R1','R2']);assert.deepEqual(out.groups[0].mechanismMatches,reversed.groups[0].mechanismMatches);assert.equal(a.mechanismMatches.length,1);assert.equal(b.mechanismMatches.length,1);
});
test('missing temporal evidence uses deterministic ranking and leaves coverage unavailable',()=>{
 const a=group('A',[],{priority:20}),b=group('B',[],{priority:10});
 const out=selectMechanismCandidateGroups([b,a],{causalComplete:false,coverage:.8},{maxFactors:1});assert.deepEqual(out.groups,[a]);assert(!out.coverage.available);assert(!out.coverage.complete);assert.equal(out.coverage.reason,'CAUSAL_EVIDENCE_UNAVAILABLE');assert.equal(out.coverage.selectedReferenceShare,null);
});
test('a known relation without an admissible factor is reported independently from factor budget',()=>{
 const p=plan([{key:'A',seconds:100},{key:'B',seconds:50}]);const out=selectMechanismCandidateGroups([group('A',[match('A')])],p,{maxFactors:6});assert.deepEqual(out.coverage.noFactorRelations,['B']);assert.equal(out.coverage.reason,'NO_ADMISSIBLE_FACTOR');
});
test('a connected-symptom hypothesis remains a diagnostic probe without claiming known causal coverage',()=>{
 const p=plan([{key:'A',seconds:100}]),a=group('belt',[{...match('A','PROPAGATION_MITIGATION'),needsDiscrimination:true}],{tier:'ZERO',band:1});
 const out=selectMechanismCandidateGroups([a],p);assert.deepEqual(out.groups,[a]);assert.deepEqual(out.coverage.coveredRelations,[]);assert.deepEqual(out.coverage.discriminationOnlyRelations,['A']);assert.deepEqual(out.coverage.discriminationRelations,['A']);assert.equal(out.coverage.coveredReferenceSeconds,0);assert.equal(out.coverage.reason,'DISCRIMINATION_REQUIRED');assert(!out.coverage.knownComplete);
});
