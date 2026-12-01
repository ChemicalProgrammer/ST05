import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
const read=name=>fs.readFileSync('apps-script/'+name,'utf8');
const script=name=>read(name).match(/<script>([\s\S]*)<\/script>/)[1];

test('calculation dialog renders every formula as MathML in both languages and closes',()=>{
  const dom=new JSDOM('<!doctype html>'+read('CalculationReference.html'),{runScripts:'outside-only'});
  try{
    const w=dom.window;
    w.eval(script('KaTeX.html'));w.eval(script('MinimalMode.html'));w.eval(script('CalculationReference.html'));
    let resized;
    w.ResizeObserver=class {constructor(callback){resized=callback;}observe(){}disconnect(){}};
    const dialog=w.document.querySelector('dialog');
    dialog.showModal=()=>dialog.setAttribute('open','');
    dialog.close=()=>dialog.removeAttribute('open');
    for(const lang of ['en','es']){
      w.document.documentElement.lang=lang;w.STCalculationReference.open();
      assert(dialog.open);
      assert.equal(dialog.querySelector('#calculation-reference-note'),null);
      assert.equal(dialog.querySelectorAll('tbody tr[data-calculation]').length,23);
      assert.equal(dialog.querySelectorAll('.calculation-group').length,5);
      assert(dialog.querySelectorAll('math').length>=23);
      assert.equal(dialog.querySelectorAll('.diagnosis-resizer').length,3);
      const headers=[...dialog.querySelectorAll('thead th')].map(cell=>cell.textContent);
      assert.deepEqual(headers,lang==='es'?['Indicador','Fórmula','Variables','Explicación y bases']:['Metric','Formula','Variables','Explanation and basis']);
      for(const row of dialog.querySelectorAll('tr[data-calculation]')){
        assert.equal(row.children.length,4);
        assert(row.children[2].querySelectorAll('.calculation-variables li').length>0);
        assert(row.children[2].querySelector('math'));
        assert(row.children[3].textContent.length>0);
      }
      assert([...dialog.querySelectorAll('.calculation-group th')].every(cell=>cell.colSpan===4));
      const col=dialog.querySelector('col');
      const width=parseFloat(col.style.width);
      dialog.querySelector('.diagnosis-resizer').dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
      assert.equal(parseFloat(col.style.width),width+2);
      assert.equal([...dialog.querySelectorAll('col')].reduce((sum,c)=>sum+parseFloat(c.style.width),0),100);
      assert.equal(dialog.querySelectorAll('merror').length,0);
      const formula=dialog.querySelector('td[data-formula]');
      Object.defineProperty(formula,'clientWidth',{value:200,configurable:true});
      const term=formula.querySelector('.calculation-term');
      Object.defineProperty(term,'scrollWidth',{value:400,configurable:true});
      resized();
      assert(parseFloat(term.style.fontSize)<1.5);
      Object.defineProperty(formula,'clientWidth',{value:800,configurable:true});
      resized();
      assert.equal(term.style.fontSize,'1.5em');
      assert.match(dialog.textContent,lang==='es'?/Velocidad recomendada de máquina/:/recommended machine speed/);
      w.document.getElementById('calculation-reference-close').click();
      assert(!dialog.open);
    }
    const page=read('WebApp.html');
    assert(page.indexOf('id="save-case"')<page.indexOf('id="open-calculation-reference"'));
    assert(page.indexOf('id="open-calculation-reference"')<page.indexOf('id="toggle-gemini"'));
  }finally{dom.window.close();}
});

test('Basic complete export retains every simulation and adds the displayed diagnosis without mutating the case',()=>{
  const dom=new JSDOM('',{runScripts:'outside-only'});
  try{
    const w=dom.window;let blob;
    w.URL.createObjectURL=value=>{blob=value;return 'blob:test';};
    w.URL.revokeObjectURL=()=>{};
    w.HTMLAnchorElement.prototype.click=function(){};
    w.__ST_TEXT__=key=>key;
    w.eval(script('Reports.html'));w.eval(script('Settings.html'));
    const diagnosis={rows:[{equipment:'Filler',observation:'Repeated stops'}]};
    let observerCalls=0;
    w.STScenarioSearch={controlDiagnostics:()=>{observerCalls++;return {findings:['Repeated stops']};}};
    w.STMinimalMode={isMinimal:()=>true,diagnosisTable:simulation=>{
      if(simulation.id==='d')throw Error('Incomplete format geometry');
      return simulation.id==='a'?diagnosis:{rows:[]};
    }};
    const record={id:'case',name:'Case',metadata:{note:'keep'},simulations:[
      {id:'a',equipment:[{id:'f',name:'Filler'}],dynamicConfig:{seed:17},results:{summary:{outputCount:4},equipmentMetrics:{f:{failureSeconds:5}},replicationStatus:{state:'COMPLETE',rounds:1}}},
      {id:'b',equipment:[],dynamicConfig:{seed:19},whatIf:{evaluations:[{tier:'ZERO'}]}},
      {id:'c',equipment:[],observations:{diagnosisTable:{rows:[{equipment:'Saved machine'}]}}},
      {id:'d',equipment:[],dynamicConfig:{seed:20}},
      {id:'e',equipment:[],results:{summary:{outputCount:3},equipmentMetrics:{machine:{failureSeconds:7}}}}
    ]};
    const before=JSON.stringify(record);
    w.STReports.exportCompleteCase(record);
    const reader=new w.FileReader();
    return new Promise((resolve,reject)=>{
      reader.onload=()=>{
        try{
          const saved=JSON.parse(reader.result);
          assert.equal(saved.simulations.length,5);
          assert.equal(saved.simulations[0].results.summary.outputCount,4);
          assert.deepEqual(saved.simulations[0].observations.diagnosisTable,diagnosis);
          assert.equal(saved.simulations[0].observations.simulationId,'a');
          assert.equal(saved.simulations[1].whatIf.evaluations[0].tier,'ZERO');
          assert.equal(saved.simulations[0].observations.diagnosisCoverage.simulationComplete,true);
          assert.deepEqual(saved.simulations[1].observations.diagnosisTable,{rows:[]});
          assert.equal(saved.simulations[1].observations.diagnosisCoverage.scope,'STATIC_ONLY');
          assert.deepEqual(saved.simulations[2].observations,record.simulations[2].observations);
          assert.equal(saved.simulations[3].observations.diagnosisGenerationError,'Incomplete format geometry');
          assert.equal(saved.simulations[4].observations.diagnosisCoverage.scope,'STATIC_ONLY');
          assert.equal(saved.simulations[4].observations.diagnosisCoverage.hasSavedResult,true);
          assert.equal(saved.simulations[4].results.equipmentMetrics.machine.failureSeconds,7);
          assert.equal(observerCalls,1);
          assert.equal(JSON.stringify(record),before);
          resolve();
        }catch(error){reject(error);}finally{dom.window.close();}
      };
      reader.onerror=reject;reader.readAsText(blob);
    });
  }catch(error){dom.window.close();throw error;}
});
