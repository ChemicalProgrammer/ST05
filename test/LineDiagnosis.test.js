import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';

test('line diagnosis separates observation and duration in the displayed and exported table',()=>{
  const dom=new JSDOM('<!doctype html><div id="host"></div>',{runScripts:'outside-only'});
  try{
    const w=dom.window;
    const source=fs.readFileSync('apps-script/MinimalMode.html','utf8').replace(/^<script>|<\/script>\s*$/g,'');
    w.eval(source.replace('return {setupDiagnosisColumns,diagnosisTable,resultValues','return {renderLineDiagnosis,setupDiagnosisColumns,diagnosisTable,resultValues'));
    const sim={equipment:[{id:'f',name:'Filler',type:'FILLER'},{id:'c',name:'Conveyor',type:'CONVEYOR'}]};
    const diagnosis={durationSeconds:600,rounds:1,machines:[{equipmentId:'f',failureSeconds:120}],zones:[{
      equipmentId:'c',observedRounds:1,observedValues:{stopOverflow:2,overflowSeconds:30,delayReserveLoss:1,coverageReserveShortfall:1}
    }]};
    for(const language of ['en','es']){
      w.document.documentElement.lang=language;
      const data=w.STMinimalMode.diagnosisTable(sim,diagnosis);
      assert.equal(data.headers.length,5);
      assert.equal(data.headers[2],language==='es'?'Tiempo':'Time');
      assert.equal(data.rows.length,2);
      assert.equal(data.rows[0].observation,language==='es'?'Paro por falla propia':'Internal downtime');
      assert.equal(data.rows[0].time,'2 min (20%)');
      assert.equal(data.rows[1].time,'30 s (5%)');
      assert(data.rows[1].solutions.length>=2);
      const host=w.document.getElementById('host');w.STMinimalMode.renderLineDiagnosis(host,data);
      const row=host.querySelector('tbody tr');
      assert.equal(row.children.length,5);
      assert.equal(row.children[1].textContent,data.rows[0].observation);
      assert.equal(row.children[2].textContent,data.rows[0].time);
      assert.equal(host.querySelectorAll('.diagnosis-resizer').length,4);
      assert.equal(host.querySelectorAll('col').length,5);
    }
  }finally{dom.window.close();}
});
