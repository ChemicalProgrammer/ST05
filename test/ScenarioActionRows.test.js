import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
import postcss from 'postcss';
const source=fs.readFileSync('apps-script/MinimalMode.html','utf8');
const helper=source.slice(source.indexOf('  function enablePortfolioSelection('),source.indexOf('  function renderPortfolio('));
function fixture(){
 const dom=new JSDOM('<table class="minimal-portfolio-actions"><tbody><tr><td rowspan="3"><input type="checkbox" checked></td><td rowspan="3">Medium</td><td>Length</td><td rowspan="3">Gain</td></tr><tr><td><input type="number" value="2"></td></tr><tr><td>Speed</td></tr></tbody><tbody><tr><td><input type="checkbox" checked></td><td>Zero</td><td>Delay</td><td>Gain</td></tr></tbody></table>');
 const table=dom.window.document.querySelector('table'),rows=[...table.tBodies].flatMap(b=>[...b.rows]);new Function(helper+'return enablePortfolioSelection;')()(table);
 const click=(row,options={})=>row.cells[0].dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true,...options}));
 const selected=()=>rows.map((row,i)=>row.getAttribute('aria-selected')==='true'?i:-1).filter(i=>i>=0);
 return {dom,table,rows,click,selected};
}
test('selecting a later detail row marks the logical row and its shared leading and trailing cells',()=>{
 const h=fixture();try{
  h.click(h.rows[2]);assert.deepEqual(h.selected(),[2]);
  const shared=h.table.querySelectorAll('tbody:has(tr[aria-selected=true]) > tr > [rowspan]');assert.equal(shared.length,3);assert.equal(shared[2].textContent,'Gain');
  assert(h.table.querySelector('input[type=checkbox]').checked);
 }finally{h.dom.window.close();}
});
test('Ctrl and Shift select across action row groups without toggling inclusion checkboxes',()=>{
 const h=fixture();try{
  h.click(h.rows[1]);h.click(h.rows[3],{ctrlKey:true});assert.deepEqual(h.selected(),[1,3]);h.click(h.rows[3],{ctrlKey:true});assert.deepEqual(h.selected(),[1]);
  h.click(h.rows[0]);h.click(h.rows[3],{shiftKey:true});assert.deepEqual(h.selected(),[0,1,2,3]);assert([...h.table.querySelectorAll('input[type=checkbox]')].every(c=>c.checked));
  h.click(h.rows[2]);assert.deepEqual(h.selected(),[2]);
 }finally{h.dom.window.close();}
});
test('checkbox and numeric editing preserve row selection and keep their native keyboard behavior',()=>{
 const h=fixture();try{
  h.click(h.rows[2]);const checkbox=h.table.querySelector('input[type=checkbox]'),number=h.table.querySelector('input[type=number]');checkbox.click();assert.equal(checkbox.checked,false);assert.deepEqual(h.selected(),[2]);number.click();assert.deepEqual(h.selected(),[2]);
  const event=new h.dom.window.KeyboardEvent('keydown',{key:' ',bubbles:true,cancelable:true});checkbox.dispatchEvent(event);assert.equal(event.defaultPrevented,false);assert.deepEqual(h.selected(),[2]);
  h.rows[1].dispatchEvent(new h.dom.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));assert.deepEqual(h.selected(),[1]);assert.equal(checkbox.checked,false);
 }finally{h.dom.window.close();}
});
test('action interaction styles parse and use shared hover and primary selection colors',()=>{
 const css=fs.readFileSync('apps-script/MinimalModeStyles.html','utf8').replace(/<\/?style>/g,'');const root=postcss.parse(css);const declarations=[];root.walkRules(rule=>{if(rule.selector.includes('.minimal-portfolio-actions'))declarations.push(rule.toString());});assert(declarations.join('\n').includes('var(--table-row-hover)'));assert(declarations.join('\n').includes('var(--accent)'));
});


test('hover cannot override the selected background in middle cells while shared cells stay selected',()=>{
 const css=fs.readFileSync('apps-script/MinimalModeStyles.html','utf8').replace(/<\/?style>/g,'');const root=postcss.parse(css);let selection='';
 root.walkRules(rule=>{if(rule.selector.includes('.minimal-portfolio-actions')&&rule.selector.includes('aria-selected'))selection+=rule.selector+'{background:rgb(0,128,0)}';});
 // Concrete colors isolate the cascade from CSS variable/color-mix support.
 // An attribute emulates :hover at the same specificity, loaded after selection.
 const dom=new JSDOM('<style>'+selection+'.app-table-frame tbody tr[data-hover] > td{background:rgb(255,0,0)}</style><div id="minimal-joint-actions"><div class="app-table-frame"><table class="minimal-portfolio-actions"><tbody><tr data-hover aria-selected="true"><td rowspan="2">First</td><td>Middle</td><td rowspan="2">Last</td></tr><tr><td>Next</td></tr></tbody></table></div></div>');
 const cells=dom.window.document.querySelectorAll('tbody tr:first-child > td');assert.equal(cells.length,3);assert([...cells].every(cell=>dom.window.getComputedStyle(cell).backgroundColor==='rgb(0, 128, 0)'));dom.window.close();
});
