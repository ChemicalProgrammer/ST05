import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const browser={};
function load(name,window){
  const html=fs.readFileSync('apps-script/'+name+'.html','utf8');
  new Function('window',html.match(/<script>([\s\S]*?)<\/script>/)[1])(window);
}
load('SimulationEngine',browser);
load('Simulation2DEngine',browser);
const unobserved={};load('Simulation2DEngine',unobserved);
const machine={kind:'machine',rate:2,batch:1,startDelay:0,rampSeconds:0,capacityBottles:30,residenceSeconds:0,inputBottleFactor:1,bottlesPerUnit:1};
const definitions=[{...machine,id:'feed'},{id:'belt',kind:'belt',length:100,speed:100,packageLength:20,pitch:25,packedGap:0,prime:null,backup:null},{...machine,id:'fill'}];
function run(engine,checkpoint){
  const model=engine.create(definitions,1,checkpoint,{referenceId:'fill'});
  model.configure({failures:false});return model;
}
function advance(model,count){for(let n=0;n<count;n++)model.step(.25);}
test('physical starvation links to the upstream stop and preserves production and incident continuity across a save',()=>{
  const observed=run(browser.STSimulation2DEngine),control=run(unobserved.STSimulation2DEngine);
  for(const model of [observed,control]){advance(model,80);model.control('feed','STOP');advance(model,80);}
  const resumed=run(browser.STSimulation2DEngine,JSON.parse(JSON.stringify(observed.snapshot())));
  for(const model of [observed,resumed,control])advance(model,80);
  const chains=observed.observations();
  assert.equal(chains.observedSeconds,60);
  assert.equal(chains.referenceId,'fill');
  assert.ok(chains.lossGroups.some(g=>g.key==='feed:STOPPED'&&g.seconds>0&&g.links.some(l=>l.via==='belt')));
  assert.equal(chains.lossGroups.reduce((total,g)=>total+g.seconds,0),chains.referenceLossSeconds);
  assert.equal(chains.dynamicBottlenecks.observedSeconds,60);
  assert.deepEqual(JSON.parse(JSON.stringify(resumed.observations())),JSON.parse(JSON.stringify(chains)));
  assert.deepEqual(observed.snapshot().line,control.snapshot().line);
  const legacy=run(browser.STSimulation2DEngine,control.snapshot());advance(legacy,4);
  assert.equal(legacy.observations().observationStart,60);
  assert.equal(legacy.observations().observedSeconds,1);
});
test('the Spanish 2D observation view renders the current round and its own Pareto',async()=>{
  const {JSDOM}=await import('jsdom');
  const dom=new JSDOM('<html lang="es"><body><main></main></body></html>',{runScripts:'outside-only'});
  try{
    const w=dom.window;
    w.STScenarioSearch=browser.STScenarioSearch;
    w.eval(fs.readFileSync('apps-script/MinimalMode.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1]);
    const model=run(browser.STSimulation2DEngine);
    model.control('feed','STOP');advance(model,20);
    const host=w.document.querySelector('main');
    w.STMinimalMode.render2DObservations(host,model.observations(),definitions,22,3);
    const captions=()=>Array.from(host.querySelectorAll('caption'),c=>c.textContent);
    assert.deepEqual(captions(),['Eventos','Relaciones','Hipótesis']);
    assert.doesNotMatch(host.textContent,/semilla|ronda|promedio/i);
    assert.ok(host.querySelector('.diagnosis-events-table [data-event-id]'));
    w.STMinimalMode.render2DObservations(host,null,definitions,99,1);
    assert.deepEqual(captions(),['Eventos','Relaciones','Hipótesis']);
    assert.equal(host.querySelector('[data-event-id]'),null);
  }finally{dom.window.close();}
});
test('2D records sensor, stop command and upstream response on the physical belt',()=>{
  const defs=[definitions[0],{...definitions[1],backup:60,blockDelay:.5,clearDelay:.5,responseDelay:.5,residual:0},definitions[2]];
  const model=browser.STSimulation2DEngine.create(defs,1,undefined,{referenceId:'feed'});
  model.configure({failures:false});model.control('fill','STOP');
  advance(model,80);
  const groups=model.observations().episodeTimeline.groups;
  const group=groups.find(g=>g.events.some(e=>e.state==='BACKUP_STOP'));
  assert.ok(group);
  const stop=group.events.find(e=>e.state==='BACKUP_STOP');
  const command=group.events.find(e=>e.id===stop.parentId);
  assert.equal(command.catalogId,'F22');
  assert.equal(group.events.find(e=>e.id===command.parentId).catalogId,'F21');
});
test('numerical observation tables use their own rounds and end with at most ten supported hypotheses',async()=>{
  const {JSDOM}=await import('jsdom');
  const dom=new JSDOM('<html lang="en"><body><main></main></body></html>',{runScripts:'outside-only'});
  try{
    const w=dom.window,host=w.document.querySelector('main');
    w.STScenarioSearch=browser.STScenarioSearch;
    w.eval(fs.readFileSync('apps-script/ScenarioConfiguration.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1]);
    const script=fs.readFileSync('apps-script/MinimalMode.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
    w.eval(script.replace('return {render2DObservations,','return {renderLineDiagnosis,render2DObservations,'));
    const rows=Array.from({length:12},(_,n)=>({key:n+':FAILURE',origin:'Station '+n,primary:true,referenceSeconds:60,share:1/12,cumulativeShare:(n+1)/12}));
    const data={language:'en',causal:{complete:true,rows,referenceName:'Filler'}};
    w.STMinimalMode.renderLineDiagnosis(host,data,[{round:1,seed:937}],{equipment:[]});
    assert.deepEqual(Array.from(host.querySelectorAll('caption'),c=>c.textContent),['Events · average durations','Relationships','Hypotheses']);
    assert.equal((host.textContent.match(/average/gi)||[]).length,1);
    assert.doesNotMatch(host.textContent,/seed|round/i);
    assert.equal(host.querySelector('.diagnosis-hypotheses-table tbody').rows.length,10);
    assert.equal(host.querySelector('p,h4,ol'),null);
    const rules=[{kind:'replacement',tier:'HIGH',enabled:false},{kind:'length',tier:'MEDIUM',enabled:true}];
    const record={metadata:{scenarioPackages:{selected:'custom',packs:[{id:'custom',rules}]}}};
    w.STMinimalMode.sync({activeCase:record});
    rows[11].sourceEquipmentId='11';
    rows[11].links=[{from:'11',via:'buffer',to:'Filler'}];
    w.STMinimalMode.renderLineDiagnosis(host,data,[],{equipment:[{id:'buffer',name:'Feed belt'}]});
    const hypotheses=host.querySelector('.diagnosis-hypotheses-table');
    assert.equal(hypotheses.tBodies[0].rows.length,1);
    assert.match(hypotheses.textContent,/Feed belt/);
    assert.doesNotMatch(hypotheses.textContent,/replacement/);
    rules[1].enabled=false;
    w.STMinimalMode.renderLineDiagnosis(host,data,[],{equipment:[]});
    assert.match(host.textContent,/No prioritized origin supports an enabled action/);
    w.STMinimalMode.render2DObservations(host,null,definitions,41,1);
    assert.doesNotMatch(host.textContent,/seed 937|Station 0/);
  }finally{dom.window.close();}
});
