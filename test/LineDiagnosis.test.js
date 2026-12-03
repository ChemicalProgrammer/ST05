import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
import {analyzeLinePerformance} from '../src/analysis/LinePerformanceAnalysis.js';
import {normalizeFormatCatalog,resolvePackingFormats} from '../src/simulation/FormatCatalog.js';
import {projectMachineDesign} from '../src/simulation/SimulationValidation.js';

test('line diagnosis separates observation and duration in the displayed and exported table',()=>{
  const dom=new JSDOM('<!doctype html><div id="host"></div>',{runScripts:'outside-only'});
  try{
    const w=dom.window;
    const source=fs.readFileSync('apps-script/MinimalMode.html','utf8').replace(/^<script>|<\/script>\s*$/g,'');
    w.eval(source.replace('return {renderSearchWorkflow,setupDiagnosisColumns,diagnosisTable,resultValues','return {renderLineDiagnosis,renderSearchWorkflow,setupDiagnosisColumns,diagnosisTable,resultValues'));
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


test('diagnosis uses the exact V-Graph recommendation for every machine and classifies capacity limits',()=>{
  const dom=new JSDOM('<!doctype html><html data-ui-mode="basic"><body></body></html>',{runScripts:'outside-only'});
  try{
    const w=dom.window;
    w.SimulatorEngine={analyzeLinePerformance,normalizeFormatCatalog,resolvePackingFormats,projectMachineDesign};
    for(const file of ['LinePerformance','MinimalMode','Settings'])w.eval(fs.readFileSync('apps-script/'+file+'.html','utf8').replace(/^<script>|<\/script>\s*$/g,''));
    const filler={id:'f',name:'Filler',type:'FILLER',nominalRatePerSecond:4};
    const packer={id:'p',name:'Packer',type:'PACKER',nominalRatePerSecond:.25,unitOfFlow:'CASES',noiseProfile:{reliability:{mtbfMinutes:10,mttrMinutes:2}},processData:{equipment:{maximumSpeedBpm:20}}};
    const belt={id:'b',name:'Conveyor',type:'CONVEYOR',processData:{accumulation:{usableLengthMm:10000,productLengthMm:100,productPitchMm:110,conveyorSpeedMmPerSecond:500,primeSensorPositionMm:9000,backupSensorPositionMm:1000}}};
    const sim={id:'sim',equipment:[filler,belt,packer],dynamicConfig:{}};
    const record={engineConfig:{packConfiguration:{bottlesPerCase:12}},metadata:{}};
    w.STProducts={currentFormat:()=>null,linePackSize:()=>12};
    const graph=w.STLinePerformance.designProfile(null,sim.equipment);
    const profile=w.STLinePerformance.simulationProfile(sim,record);
    w.STScenarioSearch={controlDiagnostics:()=>({durationSeconds:600,rounds:1})};
    sim.results={durationSeconds:600,summary:{},equipmentMetrics:{}};
    assert.deepEqual(profile.points.map(point=>point.recommendedBpm),graph.points.map(point=>point.recommendedBpm));
    assert.equal(profile.points[1].recommendedBpm,216);
    for(const language of ['en','es']){
      w.document.documentElement.lang=language;
      const table=w.STMinimalMode.diagnosisTable(sim,{durationSeconds:600,rounds:1},record);
      assert.equal(table.rows.length,2);
      assert.deepEqual(Array.from(table.rows,row=>row.equipment),['Filler','Packer']);
      assert(table.rows.every(row=>row.time==='—'));
      assert(table.rows[1].cause.includes('216 bpm'));
      assert.equal(table.rows[1].solutions[0].tier,'ZERO');
      assert.equal(table.rows[0].solutions[0].tier,'ZERO');
      const exported=w.STSettings.conveyorObservationExport(sim,record).diagnosisTable;
      assert.deepEqual(exported,table);
    }
    delete sim.results;
    const configurationOnly=w.STSettings.conveyorObservationExport(sim,record);
    assert.equal(configurationOnly.diagnosisCoverage.scope,'STATIC_ONLY');
    assert.equal(configurationOnly.diagnosisCoverage.hasSavedResult,false);
    assert.equal(configurationOnly.controlDiagnosis,null);
    assert.equal(configurationOnly.diagnosisTable.rows.length,2);
    assert(configurationOnly.diagnosisTable.rows[1].cause.includes('216 bpm'));
    w.STProducts.linePackSize=()=>999;
    assert.equal(w.STLinePerformance.simulationProfile(sim,record).points[1].recommendedBpm,216);
    packer.processData.equipment.maximumSpeedBpm=15;
    assert.equal(w.STMinimalMode.diagnosisTable(sim,null,record).rows[1].solutions[0].tier,'HIGH');
    delete packer.processData.equipment.maximumSpeedBpm;
    assert.equal(w.STMinimalMode.diagnosisTable(sim,null,record).rows[1].solutions[0].tier,'FIELD');
    delete packer.noiseProfile.reliability;
    const missing=w.STMinimalMode.diagnosisTable(sim,null,record).rows[1];
    assert.equal(missing.solutions[0].tier,'FIELD');
    assert(!missing.cause.includes('null'));
    delete record.engineConfig.packConfiguration;
    const unknownPack=w.STMinimalMode.diagnosisTable(sim,null,record).rows[1];
    assert(!unknownPack.cause.includes('bpm'));
  }finally{dom.window.close();}
});
