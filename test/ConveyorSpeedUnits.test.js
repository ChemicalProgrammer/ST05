import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';

test('scenario conveyor speeds convert both stored units to m/s while machine production rates retain their units',()=>{
 const dom=new JSDOM('<!doctype html>',{runScripts:'outside-only'});
 try{
  const w=dom.window;w.__ST_TEXT__=key=>key;
  w.eval(fs.readFileSync('apps-script/WhatIf.html','utf8').replace(/^<script>|<\/script>\s*$/g,''));
  const equipment=[{id:'belt',name:'Conveyor 1'}];
  const belt=w.STWhatIf.changeInfo({equipmentId:'belt',path:'processData.accumulation.conveyorSpeedMmPerSecond',before:500,after:1250,unit:'mm/s'},equipment);
  assert.equal(belt.before,'0.5 m/s');assert.equal(belt.after,'1.25 m/s');
  const small=w.STWhatIf.changeInfo({equipmentId:'belt',path:'processData.accumulation.conveyorSpeedMmPerSecond',before:1,after:.001,unit:'mm/s'},equipment);
  assert.equal(small.before,'0.001 m/s');assert.equal(small.after,'0.000001 m/s');
  const discharge=w.STWhatIf.changeInfo({equipmentId:'belt',path:'processData.upstream.dischargeVelocityMPerMinute',before:30,after:60,unit:'m/min'},equipment);
  assert.equal(discharge.before,'0.5 m/s');assert.equal(discharge.after,'1 m/s');
  const machine=w.STWhatIf.changeInfo({equipmentId:'belt',path:'nominalRatePerSecond',before:5,after:6,unit:'units/s'},equipment);
  assert.equal(machine.before,'5 units/s');assert.equal(machine.after,'6 units/s');
  const unavailable=w.STWhatIf.changeInfo({equipmentId:'belt',path:'processData.accumulation.conveyorSpeedMmPerSecond',before:null,after:0,unit:'mm/s'},equipment);
  assert(unavailable.before.includes('scenario.not_set'));assert.equal(unavailable.after,'0 m/s');
 }finally{dom.window.close();}
});
