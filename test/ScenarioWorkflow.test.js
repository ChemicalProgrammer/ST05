import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
import {createScenarioWorkflow,advanceScenarioWorkflow,finishScenarioWorkflow,selectCombinedPilotCandidates,scenarioCandidateRejection,scenarioContributionReference} from '../src/analysis/ScenarioOptimization.js';

const source=fs.readFileSync('apps-script/MinimalMode.html','utf8');

test('workflow records seven actual stages, skipped RSM, elapsed time and cancellation',()=>{
 const w=createScenarioWorkflow(0);assert.equal(w.steps.length,7);
 advanceScenarioWorkflow(w,'PARETO',0);advanceScenarioWorkflow(w,'FACTORS',100);assert.equal(w.steps[0].elapsedMs,100);assert.equal(w.steps[0].state,'COMPLETED');
 advanceScenarioWorkflow(w,'SCREENING',200);advanceScenarioWorkflow(w,'EFFECTS',600);advanceScenarioWorkflow(w,'RSM',700,'No curvature','SKIPPED');advanceScenarioWorkflow(w,'ROBUSTNESS',700);advanceScenarioWorkflow(w,'CONFIRMATION',1000);finishScenarioWorkflow(w,'COMPLETED',1500);
 assert.equal(w.steps[4].state,'SKIPPED');assert.equal(w.steps[6].elapsedMs,500);assert.equal(w.currentId,null);assert.equal(w.state,'COMPLETED');
 const cancelled=createScenarioWorkflow(0);advanceScenarioWorkflow(cancelled,'PARETO',0);finishScenarioWorkflow(cancelled,'CANCELLED',10);assert.equal(cancelled.steps[0].state,'CANCELLED');assert(cancelled.steps.slice(1).every(s=>s.state==='NOT_RUN'));
});

test('short-window pilot selection keeps diverse factors and independent references within four candidates',()=>{
 const candidate=(id,oee)=>({groups:[{changes:[{equipmentId:id,path:'timer',after:2}]}],metrics:{oee}});
 const rank=[candidate('A',80),candidate('A',79),candidate('A',78),candidate('B',65),candidate('C',60)];
 const chosen=selectCombinedPilotCandidates(rank,[],4);assert(chosen.includes(rank[3]));assert(chosen.includes(rank[4]));assert.equal(chosen.length,4);
 const selected=selectCombinedPilotCandidates(rank,[rank[4]],4);assert(selected.includes(rank[4]));assert.equal(rank[0].metrics.oee,80);
});

test('rejections distinguish overflow, practical significance and original-run regression',()=>{
 const base={oee:60,throughput:100,overflowUnits:0};
 assert.equal(scenarioCandidateRejection(base,{...base,oee:62,overflowUnits:1},{passed:false,reason:'PRACTICAL_GAIN_NOT_ESTABLISHED'}),'OVERFLOW_REGRESSION');
 assert.equal(scenarioCandidateRejection(base,{...base,oee:62},{passed:false,reason:'PRACTICAL_GAIN_NOT_ESTABLISHED'}),'PRACTICAL_GAIN_NOT_ESTABLISHED');
 assert.equal(scenarioCandidateRejection(base,base,null,true),'NO_ORIGINAL_OEE_GAIN');
 assert.equal(scenarioCandidateRejection(base,{...base,oee:62,throughput:101},null,true),null);
});

function domHelpers(dom){const w=dom.window;return {window:w,document:w.document,node:(tag,text,cls)=>{const e=w.document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;},local:(en,es)=>w.document.documentElement.lang==='es'?es:en,number:n=>String(n),tr:t=>t};}

test('Ctrl+Shift+D shows the current workflow and preserves its event table across updates and reopen',()=>{
 const dom=new JSDOM('<body></body>'),w=dom.window;w.document.documentElement.lang='es';
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 const sim={id:'sim'},r={},workflow=createScenarioWorkflow(0);advanceScenarioWorkflow(workflow,'ROBUSTNESS',0);workflow.batch={detail:'Pilotos · 2/4 · Rondas 1/3'};
 workflow.pareto={referenceId:'filler',coverage:.85,causalComplete:true,observedRounds:3,expectedRounds:3,totalSeconds:30,chains:[{key:'packer:FAILURE',equipmentId:'packer',state:'FAILURE',originSeconds:5,seconds:30,share:1,cumulativeShare:1,primary:true,continuedSeconds:25,links:[{from:'packer',to:'filler',via:'belt'}]}],recommendations:[{tier:'ZERO',equipmentId:'belt',path:'sensor.delay',lossChains:['packer:FAILURE']}],untransmittedOrigins:[],historyTruncated:true};

 const context={...domHelpers(dom),performance:{now:()=>1500},owner:()=>sim,result:()=>r,ownerKey:()=>sim.id,isMinimal:()=>true,portfolio:()=>null,describeTraceGroups:()=>'',setupDiagnosisColumns:(_wrap,table,labels)=>{const row=table.createTHead().insertRow();for(const label of labels){const th=w.document.createElement('th');th.textContent=label;row.append(th);}}};
 w.STScenarioExplorer={combinedWorkflow:{simulationId:sim.id,result:r,workflow}};
 const helpers=source.slice(source.indexOf('  function appendTraceRow('),source.indexOf('  function rejectionReason('));
 const api=new Function(...Object.keys(context),`let traceDialog=null,traceOwner='sim',traceResult=result(),traceLines=[['Exploration','A','60%','']],traceWidths={};${helpers};return {showSearchTrace,renderSearchWorkflow,traceStep,dialog:()=>traceDialog};`)(...Object.values(context));
 assert(api.showSearchTrace());const dialog=api.dialog();assert.match(dialog.querySelector('.minimal-pareto-details').textContent,/Conclusiones de Pareto/);assert.match(dialog.querySelector('.minimal-pareto-details').textContent,/packer → filler/);assert.match(dialog.querySelector('.minimal-pareto-details').textContent,/sensor.delay/);assert.match(dialog.querySelector('.minimal-pareto-details').textContent,/totales conservan/);assert.equal(dialog.querySelectorAll('[data-workflow-step]').length,7);assert.match(dialog.querySelector('.minimal-workflow-current').textContent,/6\/7/);assert.match(dialog.querySelector('.minimal-workflow-batch').textContent,/Rondas 1\/3/);assert.equal(dialog.querySelector('.minimal-search-trace-table tbody').rows.length,1);
 advanceScenarioWorkflow(workflow,'CONFIRMATION',2000);api.renderSearchWorkflow(workflow);api.traceStep('Confirmation','A','61%','Passed');assert.equal(dialog.querySelector('.minimal-search-trace-table tbody').rows.length,2);assert.match(dialog.querySelector('.minimal-search-trace-table tbody').rows[1].textContent,/7\/7/);
 workflow.pareto={...workflow.pareto,causalComplete:false,states:[],observedRounds:0};api.renderSearchWorkflow(workflow);assert.match(dialog.querySelector('.minimal-pareto-details').textContent,/Vuelve a ejecutar la simulación base/);assert.equal(dialog.querySelector('.minimal-search-trace-table tbody').rows.length,2);dialog.close();assert(api.showSearchTrace());assert.equal(dialog.querySelector('.minimal-search-trace-table tbody').rows.length,2);assert.equal(dialog.querySelectorAll('[data-workflow-step]').length,7);assert.equal(dialog.querySelector('[aria-current=step]').dataset.workflowStep,'CONFIRMATION');w.close();
});

test('combined progress has no descriptive element before the progress bar',()=>{
 const dom=new JSDOM(fs.readFileSync('apps-script/MinimalWorkspace.html','utf8'));for(const id of ['minimal-search-progress','minimal-tier-progress']){const root=dom.window.document.getElementById(id);assert.equal(root.firstElementChild.tagName,'PROGRESS');assert.equal(root.querySelector('span'),null);assert(root.querySelector('output'));}dom.window.close();
});

for(const ready of [false,true])test('unconfirmed candidates show variables and safe contribution status: '+ready,()=>{
 const dom=new JSDOM('<div id="minimal-scenario-cards"></div><button id="minimal-search"></button><div id="minimal-joint-actions"></div>'),w=dom.window;w.document.documentElement.lang='es';
 const r={},sim={name:'Line',equipment:[{id:'belt'}]},group={tier:'ZERO',enabled:true,changes:[{equipmentId:'belt',path:'timer',before:1,after:2}]};
 group.changes.push({...group.changes[0],path:'position'},{...group.changes[0],path:'speed'});
 const p={groups:[],base:60,oee:60,bestTested:{stage:'CONFIRMATION',groups:[group],baseline:{oee:58},candidate:{oee:59,durationSeconds:3600},rejectionReason:'PRACTICAL_GAIN_NOT_ESTABLISHED'}};if(ready){group.gain=1.25;p.methodology={attribution:{basis:'MARGINAL_REMOVAL',target:'REVIEW_CANDIDATE',status:'COMPLETE',run:{durationSeconds:3600,rounds:3},observations:[{groupIndex:0}]}};}sim.whatIf={jointOptimization:p};
 const context={...domHelpers(dom),state:{saving:false},busy:()=>false,portfolio:()=>p,result:()=>r,el:id=>w.document.getElementById(id),optimizationWidths:{},setupDiagnosisColumns:(_wrap,table,labels)=>{const row=table.createTHead().insertRow();for(const label of labels){const th=w.document.createElement('th');th.textContent=label;row.append(th);}},STWhatIf:{changeInfo:()=>({equipment:'Belt',parameter:'Timer'})},scaledChange:()=>[1,'s'],optimizationParameter:()=>['Sensor','Timer'],rejectionReason:c=>c,jointModel:()=>{},runPortfolio:()=>{},actions:{}};
 w.STIcons={button(){}};
 const fn=source.slice(source.indexOf('  function enablePortfolioSelection('),source.indexOf('  async function runPortfolio('));
 const render=new Function(...Object.keys(context),`let jointView=null,pendingPortfolio=null,cloningPortfolio=false;${fn};return renderPortfolio;`)(...Object.values(context));render(sim,r);
 assert.match(w.document.querySelector('#minimal-joint-actions').textContent,/sin confirmar/);assert.match(w.document.querySelector('tbody').textContent,/Belt/);assert.equal(w.document.querySelector('tbody').rows.length,3);assert.equal(w.document.querySelector('tbody').rows[0].cells[0].rowSpan,3);assert.equal(w.document.querySelector('#minimal-joint-actions').textContent.includes('Aportes marginales aproximados'),ready);if(ready){assert.match(w.document.querySelector('#minimal-joint-actions').textContent,/su mejora sigue sin confirmar/);assert.match(w.document.querySelector('tbody').rows[0].lastElementChild.textContent,/1.25/);}assert.equal(w.document.querySelector('#minimal-portfolio-clone').disabled,true);assert.match(w.document.querySelector('tfoot').textContent,/59%/);assert.match(w.document.querySelector('tfoot').textContent,/ventana de prueba/);w.close();
});


test('contribution reference reuses only the three requested confirmation seeds without mixing six-round averages',()=>{
 const run={seed:100,rounds:3,durationSeconds:600,scenarioFidelity:'PHYSICAL_PRECISE_V1'},rows=[60,61,62,20,20,20].map((oee,i)=>({seed:100+i,durationSeconds:600,oee,throughput:oee*2}));
 const value={...run,roundMetrics:rows,oee:40.5,overflowUnits:0,unitOfFlow:'bottles'},before=JSON.stringify(value),reference=scenarioContributionReference(value,run);
 assert(reference);assert.equal(reference.oee,61);assert.equal(reference.throughput,122);assert.deepEqual(reference.roundMetrics.map(r=>r.seed),[100,101,102]);assert.equal(reference.sourceReplications,6);assert.equal(JSON.stringify(value),before);
 assert.equal(scenarioContributionReference(value,{...run,seed:900}),null);assert.equal(scenarioContributionReference(value,{...run,durationSeconds:800}),null);assert.equal(scenarioContributionReference(value,{...run,scenarioFidelity:'PHYSICAL_FAST_V1'}),null);
});

test('unchecking an action does not sum overlapping marginal gains into an estimated total',()=>{
 const dom=new JSDOM('<div id="minimal-scenario-cards"></div><button id="minimal-search"></button><div id="minimal-joint-actions"></div>'),w=dom.window;
 const r={},groups=[{tier:'ZERO',enabled:true,gain:6,changes:[{equipmentId:'A',path:'timer',before:1,after:2}]},{tier:'ZERO',enabled:true,gain:7,changes:[{equipmentId:'B',path:'timer',before:1,after:2}]}];
 const p={status:'CONFIRMED_IMPROVEMENT',groups,base:50,oee:59,methodology:{attribution:{basis:'MARGINAL_REMOVAL',run:{durationSeconds:600,rounds:3}}}},sim={equipment:[],whatIf:{jointOptimization:p}};
 const context={...domHelpers(dom),state:{saving:false},busy:()=>false,portfolio:()=>p,result:()=>r,el:id=>w.document.getElementById(id),optimizationWidths:{},setupDiagnosisColumns:(_wrap,table,labels)=>{const row=table.createTHead().insertRow();for(const label of labels){const th=w.document.createElement('th');th.textContent=label;row.append(th);}},STWhatIf:{changeInfo:c=>({equipment:c.equipmentId,parameter:'Timer'})},scaledChange:()=>[1,'s'],optimizationParameter:()=>['Sensor','Timer'],rejectionReason:c=>c,jointModel:()=>{},runPortfolio:()=>{},actions:{}};
 w.STIcons={button(){}};
 const fn=source.slice(source.indexOf('  function enablePortfolioSelection('),source.indexOf('  async function runPortfolio('));
 const render=new Function(...Object.keys(context),`let jointView=null,pendingPortfolio=null,cloningPortfolio=false;${fn};return renderPortfolio;`)(...Object.values(context));render(sim,r);
 assert.match(w.document.querySelector('tfoot').textContent,/59%/);const checks=w.document.querySelectorAll('tbody input[type=checkbox]');checks[1].click();assert.equal(w.document.querySelector('tfoot td').textContent,'—');w.close();
});

for(const policy of ['TOC_PARETO_DOE_V1','PHYSICAL_FLOW_EXPERIMENTS_V1'])test(policy+' searches reopen the saved candidate only for matching inputs',()=>{
 const lookup=source.slice(source.indexOf('  function portfolio(sim)'),source.indexOf('  let traceOwner'));
 const portfolio=new Function('sourceSignature',lookup+'return portfolio;')(sim=>sim.signature);
 const saved={methodology:{policy},input:'base',signature:'case',status:'NO_CONFIRMED_IMPROVEMENT',bestTested:{groups:[{tier:'HIGH'}]}};
 const sim={results:{inputSignature:'base'},signature:'case',whatIf:{jointOptimization:saved}};
 assert.equal(portfolio(sim),saved);
 sim.signature='edited';assert.equal(portfolio(sim),null);
 sim.signature='case';sim.results.inputSignature='new';assert.equal(portfolio(sim),null);
});
