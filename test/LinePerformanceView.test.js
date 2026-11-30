import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
import {analyzeLinePerformance} from '../src/analysis/LinePerformanceAnalysis.js';

test('results render an accessible speed profile and distinguish outlet from machine throughput', () => {
  const dom = new JSDOM('<section id="line-performance"><p id="vgraph-context"></p><div id="vgraph-plot"></div><p id="vgraph-caveat"></p><table><tbody id="performance-rows"></tbody></table><p id="throughput-method"></p></section>', {runScripts:'outside-only'});
  dom.window.SimulatorEngine = {analyzeLinePerformance};
  dom.window.__ST_TEXT__ = key => key;
  dom.window.STFlowUnits={labels:()=>({count:'bottles',rate:'bpm'})};
  dom.window.eval(fs.readFileSync('apps-script/LinePerformance.html', 'utf8').replace(/^<script>|<\/script>\s*$/g, ''));
  const profile=dom.window.STLinePerformance.bottleProfile(
    [{id:'packer',processData:{flowUnits:{output:'CASES'}}}],null,
    {points:[{id:'packer',recommendedBpm:25}]},null,12);
  assert.equal(profile.points[0].recommendedBpm,300);
  assert.equal(profile.points[0].nativeRecommendedPerMinute,25);
  const machine = {id:'f',name:'Filler',type:'FILLER',nominalRatePerSecond:4,processData:{equipment:{maximumSpeedBpm:300}}};
  const result = {durationSeconds:60,unitOfFlow:'bottles',summary:{outputCount:120,lineOeePacemakerEquipmentId:'f'},equipmentMetrics:{f:{outputCount:180,stoppedSeconds:15}}};
  Object.defineProperty(dom.window.document.getElementById('vgraph-plot'),'clientWidth',{value:1440});
  dom.window.STLinePerformance.render(result, [machine]);
  const document = dom.window.document;
  assert.equal(document.querySelectorAll('#performance-rows tr').length, 1);
  assert.match(document.getElementById('throughput-method').textContent, /120(?:\.0+)? bottles/);
  assert.match(document.getElementById('throughput-method').textContent, /120(?:\.0+)? bpm/);
  assert.match(document.getElementById('performance-rows').textContent, /180/);
  assert.equal(document.querySelector('#vgraph-plot svg').getAttribute('role'), 'img');
  assert.equal(document.querySelectorAll('#vgraph-plot circle').length, 2);
  assert.equal(document.querySelectorAll('#vgraph-plot .vgraph-recommended-dot').length,1);
  assert.match(document.getElementById('performance-rows').textContent,/240/);
  const viewBox=document.querySelector('#vgraph-plot svg').getAttribute('viewBox').split(' ').map(Number);
  assert.equal(viewBox[2],1440,'SVG coordinates match the available plot width');
  assert.ok(viewBox[3]>=360,'V-Graph grows to the available viewport height');
  dom.window.close();
});


test('V-Graph keeps complete machine names using multiline SVG labels instead of ellipses',()=>{
  const dom=new JSDOM('<section id="line-performance"><p id="vgraph-context"></p><div id="vgraph-plot"></div><p id="vgraph-caveat"></p><table><tbody id="performance-rows"></tbody></table><p id="throughput-method"></p></section>',{runScripts:'outside-only'});
  try{
    const names=['Blowmolder','Bottle orienter / feeder','Robotic palletizer'];
    dom.window.SimulatorEngine={analyzeLinePerformance:()=>({
      points:names.map((name,index)=>({name,normalBpm:400+index*10,recommendedBpm:405+index*10,isPacemaker:index===1})),
      unitOfFlow:'bottles',durationSeconds:3600,outputCount:2400
    })};
    dom.window.__ST_TEXT__=key=>key;
    dom.window.STFlowUnits={labels:()=>({count:'bottles',rate:'bpm'})};
  dom.window.eval(fs.readFileSync('apps-script/LinePerformance.html','utf8').replace('<script>','').replace('</script>',''));
    const target=dom.window.document.getElementById('vgraph-plot');
    Object.defineProperty(target,'clientWidth',{value:270});
    dom.window.STLinePerformance.render(null,[]);
    const plotted=[...target.querySelectorAll('svg .vgraph-label')].filter(label=>label.querySelector('tspan'));
    assert.equal(plotted.length,names.length);
    plotted.forEach((label,index)=>{
      assert.equal([...label.querySelectorAll('tspan')].map(n=>n.textContent).join(' '),names[index]);
      assert.ok(!label.textContent.includes('…'),'name must not be shortened');
    });
    assert.ok(plotted[1].querySelectorAll('tspan').length>=2,'long labels must wrap');
  }finally{dom.window.close();}
});
