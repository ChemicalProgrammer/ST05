import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {prioritizeScenarioLosses} from '../src/analysis/ScenarioOptimization.js';
import {createEventChainObserver,observeEventChains,snapshotEventChains} from '../src/simulation/EventChainObserver.js';

const source=fs.readFileSync('apps-script/ScenarioExplorer.html','utf8');
const assignment=source.split('\n').find(line=>line.includes('evidence.phaseAudit.finalPareto=')&&line.includes('fullCandidate.controlDiagnostics'));
assert(assignment,'the full-horizon confirmation must recompute its observed Pareto');
const report=new Function('fullCandidate','diagnosticPlan','diagnosis','STScenarioSearch',`const evidence={phaseAudit:{}};${assignment};return evidence.phaseAudit.finalPareto;`);

test('independent full-horizon report uses the observed reference instead of the diagnostics object with no referenceId',()=>{
 const observer=createEventChainObserver('R');
 observeEventChains(observer,{second:0,tickSeconds:1,machines:[{id:'A',state:'FAILURE'},{id:'R',state:'STARVED'}],zones:[{id:'belt',equipmentId:'belt',upstreamId:'A',downstreamId:'R',emptyGate:true}]});
 const controlDiagnostics={version:1,rounds:1,durationSeconds:1,machines:[{equipmentId:'A',failureSeconds:1},{equipmentId:'R',starvedSeconds:1}],eventChainRounds:[snapshotEventChains(observer)],recommendations:[],zones:[]};
 assert.equal(controlDiagnostics.referenceId,undefined);
 const pareto=report({controlDiagnostics},{diagnosis:{referenceId:'old-reference'}},controlDiagnostics,{prioritizeLosses:prioritizeScenarioLosses});
 assert.equal(pareto.referenceId,'R');assert(pareto.causalComplete);assert.equal(pareto.totalSeconds,1);assert.equal(pareto.chains.length,1);assert.equal(pareto.chains[0].equipmentId,'A');
});

test('full-horizon reporting retains the declared reference for legacy controls without temporal chains',()=>{
 const controlDiagnostics={version:1,rounds:1,machines:[{equipmentId:'R',failureSeconds:4}],recommendations:[],zones:[]};
 const pareto=report({controlDiagnostics},{diagnosis:{referenceId:'R'}},controlDiagnostics,{prioritizeLosses:prioritizeScenarioLosses});
 assert.equal(pareto.referenceId,'R');assert.equal(pareto.causalComplete,false);assert.equal(pareto.totalSeconds,4);assert.equal(pareto.states[0].kind,'FAILURE');
});
