import test from 'node:test';
import assert from 'node:assert/strict';
import {designMechanismPackages,analyzeMechanismDesign} from '../src/analysis/MechanismDOE.js';

const group=(i,extra={})=>({id:'g'+i,tier:i%2?'MEDIUM':'ZERO',mechanismMatches:[{relationKey:'R'+Math.floor(i/2)}],changes:[{equipmentId:'e'+i,path:'timer',before:10,after:11+i}],...extra});
const close=(a,b)=>assert(Math.abs(a-b)<1e-8,`${a} differs from ${b}`);
function observations(plan,fn,seeds=[1,2,3]){return plan.designPoints.map(point=>{const roundMetrics=seeds.map(seed=>({seed,throughput:fn(point.levels,seed)}));return {index:point.index,feasible:true,throughput:roundMetrics.reduce((sum,row)=>sum+row.throughput/roundMetrics.length,0),roundMetrics};});}

test('small designs include the complete factorial and keep multi-parameter replacements atomic',()=>{
 const groups=[group(0),group(1,{tier:'HIGH',changes:[{equipmentId:'machine',path:'nominalRatePerSecond',after:3,interventionType:'REPLACEMENT',targetId:'replacement'},{equipmentId:'machine',path:'noiseProfile.reliability.mtbfMinutes',after:100,interventionType:'REPLACEMENT',targetId:'replacement'},{equipmentId:'machine',path:'noiseProfile.reliability.mttrMinutes',after:1,interventionType:'REPLACEMENT',targetId:'replacement'}]})];
 const before=JSON.stringify(groups),plan=designMechanismPackages(groups);
 assert(plan.ready);assert.equal(plan.type,'FULL_FACTORIAL_TWO_LEVEL_PACKAGES');assert.equal(plan.designPoints.length,4);assert.equal(plan.factors.length,2);assert.equal(plan.factors[1].changePaths.length,3);assert(plan.baseIncluded);assert.equal(plan.designPoints[0].changes.length,0);assert.equal(plan.designPoints[3].changes.length,4);assert.equal(plan.model.rank,4);assert.equal(JSON.stringify(groups),before);
});

test('D-optimal package designs retain every main factor, deliberate interactions and a strict run budget',()=>{
 const groups=Array.from({length:6},(_,i)=>group(i)),plan=designMechanismPackages(groups,{maxDesignPoints:14,interactions:[[0,1],[2,3],[4,5]]});
 assert(plan.ready);assert.equal(plan.type,'APPROXIMATE_D_OPTIMAL_PACKAGES');assert.equal(plan.designPoints.length,14);assert.equal(plan.factors.length,6);assert.equal(new Set(plan.designPoints.map(p=>p.index)).size,14);assert.equal(plan.model.parameterCount,12);assert.equal(plan.model.rank,12);assert(plan.baseIncluded);assert.equal(plan.model.residualDf,2);
 for(let i=0;i<6;i++)assert(plan.designPoints.some(p=>p.levels[i]===1)&&plan.designPoints.some(p=>p.levels[i]===-1));
 for(let i=0;i<6;i++)assert(plan.designPoints.some(p=>p.index===2**i));
 for(const mask of [3,5,6])assert(plan.designPoints.some(p=>p.index===mask));
 assert(plan.diagnosticCoverage.complete);
 assert.deepEqual(designMechanismPackages(groups,{maxDesignPoints:14,interactions:[[0,1],[2,3],[4,5]]}),plan);
});

test('physical conflicts and callback constraints are excluded, and aliased interactions are explicit',()=>{
 const groups=[group(0),group(1,{changes:[{equipmentId:'e0',path:'timer',before:10,after:15}]})];
 const plan=designMechanismPackages(groups,{validateCombination:selected=>selected.length<2});
 assert(plan.ready);assert.equal(plan.candidateCount,3);assert.equal(plan.excludedCombinations,1);assert.equal(plan.designPoints.length,3);assert.equal(plan.deferredInteractions[0].reason,'ALIASED_BY_FEASIBLE_REGION');assert.equal(plan.model.parameterCount,3);assert(plan.designPoints.every(p=>p.groupIndices.length<2));
 const required=designMechanismPackages(groups,{interactions:[{factors:[0,1],required:true}]});assert.equal(required.status,'REQUIRED_INTERACTION_NOT_ESTIMABLE');assert(!required.ready);
});

test('unidentifiable factors and inadequate budgets are reported rather than choosing the first three',()=>{
 const groups=[group(0),group(1)],linked=designMechanismPackages(groups,{validateCombination:selected=>selected.length!==1});
 assert(!linked.ready);assert.equal(linked.status,'MAIN_EFFECTS_NOT_IDENTIFIABLE');assert(linked.model.aliases.length);
 const budget=designMechanismPackages(Array.from({length:5},(_,i)=>group(i)),{maxDesignPoints:4});assert.equal(budget.status,'DESIGN_BUDGET_INSUFFICIENT');assert.equal(budget.requiredMinPoints,6);
 const limited=designMechanismPackages(Array.from({length:4},(_,i)=>group(i)),{maxDesignPoints:7});assert(limited.ready);assert.equal(limited.factors.length,4);assert(limited.deferredInteractions.some(term=>term.reason==='MODEL_ADEQUACY_RESERVE'));assert.equal(limited.model.residualDf,2);
});

test('custom designs reserve two points beyond model terms and fail explicitly when required interactions exhaust that reserve',()=>{
 const groups=Array.from({length:8},(_,i)=>group(i)),plan=designMechanismPackages(groups,{maxDesignPoints:17,interactions:'all'});
 assert(plan.ready);assert.equal(plan.factors.length,8);assert.equal(plan.designPoints.length,17);assert.equal(plan.model.parameterCount,15);assert.equal(plan.model.residualDf,2);assert(plan.model.adequacyReserve.met);assert(plan.deferredInteractions.some(term=>term.reason==='MODEL_ADEQUACY_RESERVE'));
 const required=designMechanismPackages(groups,{maxDesignPoints:17,interactions:Array.from({length:7},(_,i)=>({factors:[0,i+1],required:true}))});assert(!required.ready);assert.equal(required.status,'REQUIRED_INTERACTION_NOT_ESTIMABLE');assert.equal(required.deferredInteractions.at(-1).reason,'MODEL_ADEQUACY_RESERVE');
 const saturated=designMechanismPackages(groups,{maxDesignPoints:9});assert(saturated.ready);assert.equal(saturated.model.parameterCount,9);assert.equal(saturated.model.residualDf,0);assert(!saturated.model.adequacyReserve.met);assert(saturated.model.warnings.includes('SATURATED_DESIGN_NO_MODEL_ADEQUACY_DF'));
 assert.equal(saturated.designPoints.length,9);assert.equal(saturated.diagnosticCoverage.singletonPoints.filter(point=>point.included).length,8);assert(saturated.diagnosticCoverage.pairPoints.every(point=>!point.mandatory));assert(!saturated.diagnosticCoverage.complete);
});

test('mandatory singletons and primary pairs expose a late single winner and the smallest synergistic combination',()=>{
 const plan=designMechanismPackages(Array.from({length:8},(_,i)=>group(i)),{maxDesignPoints:17,interactions:'all'});
 assert(plan.ready);assert.equal(plan.designPoints.length,17);assert.equal(plan.model.residualDf,2);
 assert.deepEqual(plan.designPoints.slice(0,9).map(point=>point.index),[0,1,2,4,8,16,32,64,128]);
 assert(plan.model.terms.some(term=>term.id==='x0:x1'&&term.source==='CROSS_PRIMARY_MECHANISMS'));
 const singleWinner=plan.designPoints.map(point=>({point,response:point.index===128?55:point.groupIndices.includes(7)?54:50})).sort((a,b)=>b.response-a.response)[0];assert.equal(singleWinner.response,55);assert.deepEqual(singleWinner.point.groupIndices,[7]);
 const synergy=plan.designPoints.map(point=>({point,response:point.groupIndices.includes(0)&&point.groupIndices.includes(1)?70:50})).sort((a,b)=>b.response-a.response||a.point.groupIndices.length-b.point.groupIndices.length)[0];assert.equal(synergy.response,70);assert.deepEqual(synergy.point.groupIndices,[0,1]);
});

test('automatic diagnostic pairs span the first distinct primary causes and can be explicitly disabled',()=>{
 const roles=[['ORIGIN','A'],['DIRECT_CONTROL','A'],['ORIGIN','B'],['DIRECT_CONTROL','C'],['PROPAGATION_MITIGATION','D'],['ORIGIN','E']];
 const groups=roles.map(([role,relationKey],i)=>group(i,{mechanismMatches:[{role,relationKey}]}));
 const plan=designMechanismPackages(groups,{maxDesignPoints:14});assert(plan.ready);assert.deepEqual(plan.diagnosticCoverage.pairPoints.map(point=>point.factors),[[0,2],[0,3],[2,3]]);assert(plan.diagnosticCoverage.pairPoints.every(point=>point.modelIncluded&&point.mandatory&&point.included));
 const disabled=designMechanismPackages(groups,{maxDesignPoints:14,diagnosticPairs:false,includeSingletons:false});assert(disabled.ready);assert.deepEqual(disabled.diagnosticCoverage.mandatoryPointIndices,[0]);assert.deepEqual(disabled.diagnosticCoverage.pairPoints,[]);
 const partialMetadata=designMechanismPackages(groups.map(g=>({...g,mechanismMatches:[{role:'ORIGIN'}]})),{maxDesignPoints:14});assert.deepEqual(partialMetadata.diagnosticCoverage.pairPoints.map(point=>point.factors),[[0,1],[0,2],[1,2]]);
 const invalid=designMechanismPackages(groups,{diagnosticPairs:[[0,9]]});assert.equal(invalid.status,'INVALID_INTERACTION_SPECIFICATION');
});

test('per-seed regression recovers main and interaction effects despite correlated treatment vectors',()=>{
 const plan=designMechanismPackages(Array.from({length:5},(_,i)=>group(i)),{maxDesignPoints:14,interactions:[[0,2]]});
 const data=observations(plan,([a,b,c,d,e],seed)=>100+10*seed+(3+.1*(seed-2))*a-2*b+(4+.2*(seed-2))*a*c+d+.5*e);
 const before=JSON.stringify(data),analysis=analyzeMechanismDesign(plan,data);
 assert(analysis.complete&&analysis.inference.available);assert.equal(analysis.replications,3);assert.equal(analysis.pooledF.available,false);assert.equal(analysis.primaryInference,'PER_SEED_MODEL_CONTRASTS');
 close(analysis.effects.find(e=>e.id==='x0').throughput,6);close(analysis.effects.find(e=>e.id==='x1').throughput,-4);close(analysis.effects.find(e=>e.id==='x0:x2').throughput,8);close(analysis.effects.find(e=>e.id==='x0:x2').differenceInDifferences.throughput,16);
 assert.equal(analysis.effects.find(e=>e.id==='x0').statistics.throughput.df,2);assert(Number.isFinite(analysis.effects.find(e=>e.id==='x0').statistics.throughput.pAdjusted));assert(analysis.metrics.throughput.descriptiveResidualRmse<1e-9);assert.equal(JSON.stringify(data),before);
});

test('zero effect variance remains descriptive and no fake significance arises from many design points',()=>{
 const plan=designMechanismPackages([group(0),group(1)]),data=observations(plan,([a,b],seed)=>100+seed+2*a+3*b);
 const analysis=analyzeMechanismDesign(plan,data);assert(analysis.complete);assert(!analysis.inference.available);assert.equal(analysis.inference.reason,'NO_ESTIMABLE_CONTRAST_VARIANCE');assert(analysis.effects.every(e=>e.statistics.throughput.pValue===null&&e.statistics.throughput.lower===null));assert.equal(analysis.multiplicity.familySize,3);
});

test('missing points, duplicate observations, mismatched seeds and non-finite responses cannot support inference',()=>{
 const plan=designMechanismPackages([group(0),group(1)]),data=observations(plan,([a,b],seed)=>100+seed+seed*a+2*b);
 assert.equal(analyzeMechanismDesign(plan,data.slice(1)).reason,'INCOMPLETE_OR_INFEASIBLE_DESIGN');assert.equal(analyzeMechanismDesign(plan,data.concat(data[0])).reason,'DUPLICATE_DESIGN_POINTS');
 data[0].roundMetrics[0].seed=99;const unmatched=analyzeMechanismDesign(plan,data);assert(unmatched.complete);assert(!unmatched.inference.available);assert.equal(unmatched.inference.reason,'MATCHED_REPLICATIONS_REQUIRED');
 data[0].throughput=NaN;assert.equal(analyzeMechanismDesign(plan,data).reason,'MISSING_OR_NONFINITE_METRICS');
 const corrupt=structuredClone(plan);corrupt.designPoints[0].levels[0]=0;assert.equal(analyzeMechanismDesign(corrupt,data).reason,'INVALID_DESIGN_MATRIX');
 const nonfinite=observations(plan,([a,b],seed)=>100+seed+seed*a+2*b);nonfinite[1].roundMetrics[0].throughput=Infinity;const partial=analyzeMechanismDesign(plan,nonfinite);assert(!partial.inference.available);assert.equal(partial.inference.reason,'MISSING_OR_NONFINITE_REPLICATION_METRICS');
});

test('multiple replacement targets on the same equipment cannot be selected as one mixed package',()=>{
 const a=group(0,{changes:[{equipmentId:'m',path:'timer',after:12,interventionType:'REPLACEMENT',targetId:'A'}]}),b=group(1,{changes:[{equipmentId:'m',path:'rate',after:4,interventionType:'REPLACEMENT',targetId:'B'}]});
 const plan=designMechanismPackages([a,b]);assert(plan.ready);assert.equal(plan.candidateCount,3);assert(plan.designPoints.every(p=>p.groupIndices.length!==2));
});
