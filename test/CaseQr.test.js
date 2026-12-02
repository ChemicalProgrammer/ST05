import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {webcrypto, randomBytes} from 'node:crypto';
import {JSDOM} from 'jsdom';
import jsQR from 'jsqr';

const read=name=>fs.readFileSync('apps-script/'+name+'.html','utf8');
function setup(){
  const dom=new JSDOM('<!doctype html><html lang="es"><body></body></html>',{runScripts:'outside-only'}),w=dom.window;
  for(const key of ['TextEncoder','TextDecoder','Blob','CompressionStream','DecompressionStream'])w[key]=globalThis[key];
  Object.defineProperty(w.crypto,'subtle',{value:webcrypto.subtle});
  w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
  w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new w.Event('close'));};
  for(const name of ['QrEncoder','CaseQr'])w.eval(read(name).match(/<script>([\s\S]*)<\/script>/)[1]);
  return {dom,w,api:w.STCaseQr};
}
const plain=value=>JSON.parse(JSON.stringify(value));
const sample=()=>({id:'case',name:'Caso áéí',activeSimulationId:'b',metadata:{formatCatalog:{products:[{id:'bottle'}]},realData:{records:[{id:'secret'}]}},simulations:[
  {id:'a',name:'Other',equipment:[{id:'m1'}],results:{summary:{outputCount:50}},whatIf:{evaluations:[]}},
  {id:'b',name:'Active',equipment:[{id:'m2'}],dynamicConfig:{seed:42},observations:{rounds:[{round:1}]},whatIf:{searchDepth:'PRECISE',evaluations:['ALL','ZERO','MEDIUM','HIGH'].map(searchScope=>({searchScope,status:'IMPROVEMENT_REPRODUCED'}))},results:{seed:42,summary:{outputCount:100},equipmentMetrics:{m2:{runningSeconds:60}},replay:{samples:[{time:1}]},batch:{rounds:2,statistics:{outputCount:{mean:100}},rows:[{summary:{outputCount:99}}],replays:[{huge:true}]}}}
]});

function scan(w,text){
  const qr=w.qrcode(0,'M');qr.addData(text,'Byte');qr.make();
  const count=qr.getModuleCount(),scale=4,quiet=4,width=(count+quiet*2)*scale,pixels=new Uint8ClampedArray(width*width*4);pixels.fill(255);
  for(let y=0;y<count;y++)for(let x=0;x<count;x++)if(qr.isDark(y,x))for(let dy=0;dy<scale;dy++)for(let dx=0;dx<scale;dx++){
    const at=(((y+quiet)*scale+dy)*width+(x+quiet)*scale+dx)*4;pixels[at]=pixels[at+1]=pixels[at+2]=0;
  }
  const result=jsQR(pixels,width,width,{inversionAttempts:'dontInvert'});assert(result,'independent QR decoder must read generated image');return result.data;
}

test('QR categories preserve full results separately, summarize Everything, and use active simulation',()=>{
  const {dom,w,api}=setup();try{
    const record=sample(),before=JSON.stringify(record);w.STScenarioExplorer={evaluations:sim=>sim.whatIf.evaluations};
    const options=api.payloads(record),get=id=>plain(options.find(o=>o.id===id).data.data);
    assert.equal(options.length,9);assert.equal(JSON.stringify(record),before);
    const config=get('configuration');assert.equal(config.simulations.length,2);assert(config.metadata.formatCatalog);assert.equal(config.metadata.realData,undefined);
    for(const sim of config.simulations){assert.equal(sim.results,undefined);assert.equal(sim.whatIf.evaluations,undefined);assert.equal(sim.observations,undefined);}
    assert.equal(get('results').summary.outputCount,100);assert(get('results').replay);
    const all=get('all');assert.equal(all.results.replay,undefined);assert.equal(all.results.batch.rows,undefined);assert.equal(all.results.batch.replays,undefined);assert.equal(all.results.batch.rounds,2);assert(all.results.batch.statistics);
    for(const scope of ['ALL','ZERO','MEDIUM','HIGH'])assert.equal(get(scope)[0].searchScope,scope);
    assert.deepEqual(get('observations'),record.simulations[1].observations);
    w.STScenarioExplorer.evaluations=()=>[];assert.equal(api.payloads(record).find(o=>o.id==='ALL').data,null);
  }finally{dom.window.close();}
});

test('real QR images recover Unicode JSON and multipart compressed JSON without loss',async()=>{
  const {dom,w,api}=setup();try{
    const small={name:'Josué',text:'Configuración 🧪 日本語'};
    const a=await api.encode(small);assert.equal(a.frames.length,1);assert.deepEqual(plain(await api.decode([scan(w,a.frames[0])])),small);
    const large={data:randomBytes(4200).toString('base64'),repeat:'conveyor '.repeat(3000)};
    const b=await api.encode(large);assert.equal(b.encoding,'gzip-base64');assert(b.frames.length>1);
    const frames=b.frames.map(frame=>{assert(Buffer.byteLength(frame)<=2100);return scan(w,frame);});
    assert.deepEqual(plain(await api.decode([...frames].reverse().concat(frames[0]))),large);
    await assert.rejects(api.decode(frames.slice(1)),/Faltan/);
    await assert.rejects(api.encode({data:randomBytes(12000).toString('base64')}),/límite 5/);
    const other=await api.encode({data:randomBytes(3500).toString('hex')});
    await assert.rejects(api.decode([frames[0],other.frames[0]]),/distintas/);
    const packet=JSON.parse(frames[0].slice(6));packet.data=(packet.data[0]==='A'?'B':'A')+packet.data.slice(1);
    await assert.rejects(api.decode(['LLQR1:'+JSON.stringify(packet),...frames.slice(1)]),/integridad/);
  }finally{dom.window.close();}
});

test('fallback without compression preserves data and all frames remain valid QR images',async()=>{
  const {dom,w,api}=setup();try{
    w.CompressionStream=undefined;const input={text:'á'.repeat(2200)},out=await api.encode(input);assert.equal(out.encoding,'json-base64');
    assert.deepEqual(plain(await api.decode(out.frames.map(text=>scan(w,text)))),input);
  }finally{dom.window.close();}
});

test('dialog opens only with the full shortcut, supports sections, navigation, closure, and reset after blur',async()=>{
  const {dom,w,api}=setup();try{
    let requests=0;const record=sample();record.simulations[1].results.replay.samples=[{data:randomBytes(3500).toString('hex')}];
    api.connect(async()=>{requests++;return record;});
    const key=(code,extra={})=>w.document.dispatchEvent(new w.KeyboardEvent('keydown',{code,ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true,...extra}));
    key('KeyR');key('KeyQ',{ctrlKey:false});key('KeyR');assert.equal(requests,0);
    key('KeyQ');w.dispatchEvent(new w.Event('blur'));key('KeyR');assert.equal(requests,0);
    key('KeyQ');key('KeyR');await new Promise(r=>setTimeout(r,40));
    const d=w.document.getElementById('case-qr-dialog');assert(d.open);assert.equal(requests,1);assert(d.querySelector('svg'));assert.equal(d.querySelectorAll('option').length,9);
    const select=d.querySelector('select');select.value='results';select.dispatchEvent(new w.Event('change'));
    for(let i=0;i<200&&!d.querySelector('svg');i++)await new Promise(r=>setTimeout(r,10));assert(d.querySelector('svg'));
    const previous=d.querySelector('[aria-label="QR anterior"]'),next=d.querySelector('[aria-label="QR siguiente"]');assert(previous.disabled);assert(!next.disabled);
    next.click();assert.match(d.querySelector('#case-qr-page').textContent,/^2 \/ /);assert(!previous.disabled);previous.click();assert.match(d.querySelector('#case-qr-page').textContent,/^1 \/ /);
    select.value='ALL';select.dispatchEvent(new w.Event('change'));assert.match(d.textContent,/No hay datos/);
    d.querySelector('header button').click();assert(!d.open);
    key('KeyR');assert.equal(requests,1);
  }finally{dom.window.close();}
});
