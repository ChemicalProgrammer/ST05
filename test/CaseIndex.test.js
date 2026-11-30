import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';

const owner={email:'owner@example.test'};
function runtime(){
 const folders=new Map(),reads=[],logs=[];let clock=Date.now(),workspace='one',uuid=0;
 const iterator=values=>{let i=0;return {hasNext:()=>i<values.length,next:()=>values[i++]};};
 function folder(id){
  if(folders.has(id))return folders.get(id);
  const files=new Map(),children=new Map();
  let parent;
  const result={files,children,getName:()=>id.split('/').at(-1),trashed:false,
   getFolders:()=>iterator([...children.values()].filter(f=>!f.trashed)),
   getFoldersByName:name=>iterator([...children.values()].filter(f=>f.getName()===name&&!f.trashed)),
   createFolder(name){const child=folder(id+'/'+name);children.set(name,child);child.attach(result);return child;},
   attach(value){parent=value;},
   moveTo(target){parent.children.delete(result.getName());target.children.set(result.getName(),result);parent=target;},
   setTrashed(value){result.trashed=value;},
   getFiles:()=>iterator([...files.values()].filter(f=>!f.trashed)),
   getFilesByName:name=>iterator([...files.values()].filter(f=>f.name===name&&!f.trashed)),
   createFile(name,content){
    let fileParent=result;
    const file={name,content,modified:++clock,id:id+'-'+name,trashed:false,
     getName:()=>file.name,getId:()=>file.id,getLastUpdated:()=>new Date(file.modified),
     getBlob:()=>{reads.push(file.name);return {getDataAsString:()=>file.content};},
     setContent(value){if(file.fail)throw Error('private index details');file.content=value;file.modified=++clock;},
     moveTo(target){fileParent.files.delete(file.name);target.files.set(file.name,file);fileParent=target;},
     setName(value){files.delete(file.name);file.name=value;files.set(value,file);file.modified=++clock;},
     setTrashed(value){file.trashed=value;}};
    files.set(name,file);return file;
   }};
  folders.set(id,result);return result;
 }
 const ctx=vm.createContext({console:{error:line=>logs.push(line)},Utilities:{getUuid:()=>String(++uuid),DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},computeDigest:(algorithm,value)=>Array.from(createHash(algorithm).update(value,'utf8').digest())},
  MimeType:{PLAIN_TEXT:'text/plain'},LockService:{getUserLock:()=>({tryLock:()=>true,releaseLock:()=>{}})}});
 for(const name of ['TextResources.gs','ApiResponse.gs','CaseService.gs','CaseIndex.gs','Main.gs'])vm.runInContext(fs.readFileSync('apps-script/'+name,'utf8'),ctx);
 ctx.getUserSettings_=()=>({workspaceRootFolderId:workspace});ctx.getWorkspaceFolders_=()=>({cases:folder(workspace),archived:folder(workspace+'/archived'),index:folder(workspace+'/index'),legacy:folder(workspace+'/legacy')});
 ctx.getGeminiClientConfig_=()=>({configured:false});ctx.getInterfaceMode_=()=> 'BASIC';ctx.requireCurrentUser_=()=>owner;
 ctx.ST_CASE_INDEX_LIMITS.maxReadsPerBatch=2;
 function seed(id,email=owner.email){return folder(workspace).createFile(id+'.case.json',JSON.stringify({id,name:'Case '+id,ownerEmail:email,revision:1,updatedAt:'2026-10-06',equipment:[],simulations:[{id:'sim-a',name:'A',results:{largeReplay:'x'.repeat(100000)}}]}));}
 function refresh(){let result=ctx.refreshCaseCatalog_(owner);while(result.hasMore)result=ctx.refreshCaseCatalog_(owner,result.cursor);return result;}
 return {ctx,seed,refresh,reads,logs,folder:()=>folder(workspace),setWorkspace:id=>{workspace=id;},caseReads:()=>reads.filter(n=>n.endsWith('.case.json')).length};
}

test('cold bootstrap never reads case blobs; the catalog builds in bounded batches',()=>{
 const h=runtime();for(let i=0;i<5;i++)h.seed('case-'+i);
 const bootstrap=h.ctx.getBootstrap();assert(bootstrap.ok);assert.equal(bootstrap.data.cases.length,0);assert(bootstrap.data.caseCatalog.refreshRequired);assert.equal(h.caseReads(),0);
 let page=h.ctx.refreshCaseCatalog_(owner);assert.equal(h.caseReads(),2);assert.equal(page.cases.length,2);assert(page.hasMore);
 page=h.ctx.refreshCaseCatalog_(owner,page.cursor);assert.equal(h.caseReads(),4);assert.equal(page.cases.length,4);
 page=h.ctx.refreshCaseCatalog_(owner,page.cursor);assert.equal(h.caseReads(),5);assert.equal(page.cases.length,5);assert.equal(page.hasMore,false);
 assert(!JSON.stringify(page).includes('largeReplay'));
 const before=h.caseReads();const warm=h.ctx.getBootstrap();assert.equal(warm.data.cases.length,5);assert.equal(h.caseReads(),before);assert(warm.data.caseCatalog.complete);
 h.refresh();assert.equal(h.caseReads(),before,'unchanged case files require no blob reads');
});

test('catalog reads only modified cases, drops deleted files and excludes other owners and malformed JSON',()=>{
 const h=runtime(),a=h.seed('a'),b=h.seed('b');h.seed('foreign','someone@example.test');h.folder().createFile('invalid.case.json','{bad');h.refresh();
 assert.deepEqual(Array.from(h.ctx.getCaseCatalog_(owner).cases,c=>c.id).sort(),['a','b']);
 const changed=JSON.parse(a.content);changed.name='New name';changed.revision=2;a.setContent(JSON.stringify(changed));b.setTrashed(true);
 const reads=h.caseReads();const page=h.refresh();assert.equal(page.cases.length,1);assert.equal(page.cases[0].name,'New name');
 assert.equal(h.caseReads()-reads,3,'one changed file plus the unindexed foreign and malformed files');
 assert.throws(()=>h.ctx.getCase_('foreign',owner),e=>e.simulatorError.code==='CASE_NOT_FOUND');
});

test('create, save and delete update the catalog without rebuilding complete cases',()=>{
 const h=runtime(),created=h.ctx.createCase_({id:'created',name:'New'},owner);assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].name,'New');
 const saved=h.ctx.saveCase_({id:created.id,expectedRevision:1,name:'Renamed',equipment:[]},owner);
 assert.equal(saved.revision,2);assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].revision,2);assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].name,'Renamed');
 h.ctx.deleteCase_(created.id,owner);assert.equal(h.ctx.getCaseCatalog_(owner).cases.length,0);
});

test('creating a validated scenario updates the catalog revision in the same case write',()=>{
 const h=runtime();
 for(const name of ['DemoCaseFactory.gs','ScenarioEngine.gs','ScenarioService.gs'])vm.runInContext(fs.readFileSync('apps-script/'+name,'utf8'),h.ctx);
 h.ctx.createCase_({...h.ctx.createDemoCaseRequest_(),id:'scenario-case'},owner);
 const source=h.ctx.getCase_('scenario-case',owner).simulations[0];
 const proposal=h.ctx.STScenarioEngine_.plan(source).projects.find(p=>p.canApply);assert(proposal);
 h.ctx.createScenario_({caseId:'scenario-case',simulationId:source.id,expectedRevision:1,sourceSignature:h.ctx.STScenarioEngine_.signature(source),proposal:{...proposal,title:'Selected scenario'},origin:'GEMINI'},owner);
 assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].revision,2);
 assert.equal(h.ctx.getCase_('scenario-case',owner).simulations.length,5);
});

test('an index write failure never misreports a successful save, and metadata refresh repairs it',()=>{
 const h=runtime();h.ctx.createCase_({id:'a',name:'Original'},owner);h.refresh();
 const index=h.ctx.getWorkspaceFolders_().index.files.get(h.ctx.caseIndexName_(owner));index.fail=true;
 const saved=h.ctx.saveCase_({id:'a',expectedRevision:1,name:'Saved despite catalog error',equipment:[]},owner);assert.equal(saved.revision,2);
 assert.equal(h.ctx.getCase_('a',owner).name,'Saved despite catalog error');assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].name,'Original');
 assert(h.logs.some(l=>l.includes('CASE_INDEX_UPDATE_FAILED')));assert(!h.logs.join('').includes('private index details'));
 index.fail=false;h.refresh();assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].name,'Saved despite catalog error');
});

test('a case created during a partial scan is retained and stale cursors cannot restart a scan',()=>{
 const h=runtime();for(let i=0;i<4;i++)h.seed('old-'+i);
 let page=h.ctx.refreshCaseCatalog_(owner);h.ctx.createCase_({id:'new',name:'Added during scan'},owner);
 const before=h.caseReads(),stale=h.ctx.refreshCaseCatalog_(owner,'wrong');assert.equal(stale.cursor,page.cursor);assert.equal(h.caseReads(),before);
 page=h.ctx.refreshCaseCatalog_(owner,page.cursor);assert.equal(page.cases.length,5);assert(!page.hasMore);assert(page.cases.some(c=>c.id==='new'));
});

test('workspace catalogs are isolated and a missing or corrupt index can be rebuilt',()=>{
 const h=runtime();h.seed('one');h.refresh();h.setWorkspace('two');assert.equal(h.ctx.getCaseCatalog_(owner).cases.length,0);h.seed('two');h.refresh();
 assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].id,'two');h.setWorkspace('one');assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].id,'one');
 h.ctx.getWorkspaceFolders_().index.files.get(h.ctx.caseIndexName_(owner)).setContent('{invalid');assert.equal(h.ctx.getCaseCatalog_(owner).cases.length,0);h.refresh();assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].id,'one');
 const index=h.ctx.getWorkspaceFolders_().index.files.get(h.ctx.caseIndexName_(owner));index.setContent(JSON.stringify({schemaVersion:'case-index-1',ownerEmail:owner.email,entries:[null]}));
 assert.equal(h.ctx.getCaseCatalog_(owner).cases.length,0);h.refresh();assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].id,'one');
 const catalog=JSON.parse(index.content);catalog.scan={id:'bad',queue:[null],position:0};index.setContent(JSON.stringify(catalog));h.refresh();assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].id,'one');
});

test('folder storage keeps general data separate, reuses unchanged simulations and rebuilds only manifests',()=>{
 const h=runtime();h.ctx.createCase_({id:'split',name:'Separate files',simulations:[{id:'a',name:'A',results:{largeReplay:'x'.repeat(100000)}},{id:'b',name:'B'}]},owner);
 const child=h.folder().getFoldersByName('split').next(),manifest=manifestFile(child),general=JSON.parse(manifest.content);
 assert.equal(general.simulations,undefined);assert.equal(general.simulationFiles.length,2);assert(!manifest.content.includes('largeReplay'));
 const before=general.simulationFiles.map(e=>e.fileName),record=h.ctx.getCase_('split',owner);record.name='Renamed';record.expectedRevision=1;
 h.ctx.saveCase_(record,owner);assert.deepEqual(JSON.parse(manifest.content).simulationFiles.map(e=>e.fileName),before);
 h.ctx.getWorkspaceFolders_().index.files.get(h.ctx.caseIndexName_(owner)).setTrashed(true);h.reads.length=0;h.refresh();assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].name,'Renamed');
 assert(h.reads.includes('split.case.json'));assert(!h.reads.some(n=>n.includes('simulation-')));
 h.ctx.deleteCase_('split',owner);assert(child.trashed);h.refresh();assert.equal(h.ctx.getCaseCatalog_(owner).cases.length,0);assert.throws(()=>h.ctx.getCase_('split',owner));
});

test('legacy cases migrate on save and a failed manifest commit retains the previous simulations',()=>{
 const h=runtime(),legacy=h.seed('legacy');const record=h.ctx.getCase_('legacy',owner);record.expectedRevision=1;
 h.ctx.saveCase_(record,owner);assert(legacy.trashed);const child=h.folder().getFoldersByName('legacy').next(),manifest=manifestFile(child);
 const original=manifest.content;const next=h.ctx.getCase_('legacy',owner);next.expectedRevision=2;next.name='Failed draft';next.simulations[0].name='New simulation';manifest.fail=true;
 assert.throws(()=>h.ctx.saveCase_(next,owner),e=>e.simulatorError.code==='CASE_SAVE_FAILED');assert.equal(manifest.content,original);
 const recovered=h.ctx.getCase_('legacy',owner);assert.equal(recovered.revision,2);assert.equal(recovered.simulations[0].name,'A');
 assert.equal([...child.files.values()].filter(f=>!f.trashed&&f.name.includes('simulation-')).length,1);
 manifest.fail=false;h.ctx.saveCase_(next,owner);assert.equal(h.ctx.getCase_('legacy',owner).name,'Failed draft');assert.equal(h.ctx.getCase_('legacy',owner).simulations[0].name,'New simulation');
});

test('failed legacy migration leaves the old file usable and foreign folder ownership is enforced',()=>{
 const h=runtime(),legacy=h.seed('a');const original=h.folder().createFolder;
 h.folder().createFolder=function(name){const child=original.call(this,name),create=child.createFile;child.createFile=function(name,content){if(name.endsWith('.case.json'))throw Error('commit failed');return create.call(this,name,content);};return child;};
 const record=h.ctx.getCase_('a',owner);record.expectedRevision=1;assert.throws(()=>h.ctx.saveCase_(record,owner));assert(!legacy.trashed);assert.equal(h.ctx.getCase_('a',owner).revision,1);
 h.folder().createFolder=original;h.ctx.createCase_({id:'foreign-folder',name:'Private'}, {email:'another@example.test'});
 assert.throws(()=>h.ctx.getCase_('foreign-folder',owner),e=>e.simulatorError.code==='CASE_NOT_FOUND');assert.throws(()=>h.ctx.deleteCase_('foreign-folder',owner));h.refresh();assert(!h.ctx.getCaseCatalog_(owner).cases.some(c=>c.id==='foreign-folder'));
});

test('deletion removes a leftover owned legacy file so migration cleanup errors cannot resurrect a case',()=>{
 const h=runtime(),legacy=h.seed('leftover'),trash=legacy.setTrashed;legacy.setTrashed=()=>{throw Error('cleanup failed');};
 const record=h.ctx.getCase_('leftover',owner);record.expectedRevision=1;h.ctx.saveCase_(record,owner);assert(!legacy.trashed);h.refresh();assert.equal(h.ctx.getCaseCatalog_(owner).cases.length,1);assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].revision,2);
 legacy.setTrashed=trash;h.ctx.deleteCase_('leftover',owner);assert(legacy.trashed);h.refresh();assert.equal(h.ctx.getCaseCatalog_(owner).cases.length,0);
});

test('deleting an owned folder uses its manifest without requiring valid simulation results',()=>{
 const h=runtime();h.ctx.createCase_({id:'broken',name:'Broken simulation'},owner);const child=h.folder().getFoldersByName('broken').next();const manifest=JSON.parse(manifestFile(child).content);child.files.get(manifest.simulationFiles[0].fileName).setContent('{bad');
 assert.throws(()=>h.ctx.getCase_('broken',owner));h.reads.length=0;h.ctx.deleteCase_('broken',owner);assert(child.trashed);assert(!h.reads.some(n=>n.includes('simulation-')));
});

test('opening through the RPC migrates an unchanged legacy case without editing its revision or data',()=>{
 const h=runtime(),legacy=h.seed('open-migration'),original=JSON.parse(legacy.content);
 const response=h.ctx.getCase('open-migration');assert(response.ok);assert(legacy.trashed);assert.equal(response.data.storageVersion,'case-folder-1');assert.equal(response.data.revision,original.revision);assert.equal(response.data.updatedAt,original.updatedAt);
 const child=h.folder().getFoldersByName('open-migration').next(),manifest=JSON.parse(manifestFile(child).content);assert.equal(manifest.revision,1);assert.equal(manifest.simulations,undefined);assert.equal(manifest.simulationFiles.length,1);
 assert.deepEqual(JSON.parse(JSON.stringify(response.data.simulations)),original.simulations);assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].fileId,manifestFile(child).getId());
 const before=child.files.size;const next=h.ctx.getCase('open-migration');assert(next.ok);assert.equal(child.files.size,before,'opening a migrated case creates no additional simulation files');
});

test('failed automatic migration keeps a legacy case accessible and retries on the next open',()=>{
 const h=runtime(),legacy=h.seed('retry-migration'),create=h.folder().createFolder;
 h.folder().createFolder=()=>{throw Error('private conversion details');};const first=h.ctx.getCase('retry-migration');assert(first.ok);assert(first.data.storageMigrationPending);assert(!legacy.trashed);assert.equal(first.data.revision,1);assert(!h.logs.join('').includes('private conversion details'));
 h.folder().createFolder=create;const second=h.ctx.getCase('retry-migration');assert(second.ok);assert(!second.data.storageMigrationPending);assert(legacy.trashed);assert.equal(second.data.revision,1);
 const foreign=h.seed('foreign-open','other@example.test');assert.equal(h.ctx.getCase('foreign-open').ok,false);assert(!foreign.trashed);assert(!h.folder().getFoldersByName('foreign-open').hasNext());
});


test('Save fingerprints avoid simulation reads and rewrite only the edited JSON',()=>{
 const h=runtime();h.ctx.createCase_({id:'dirty-only',name:'Original',simulations:[{id:'a',name:'A'},{id:'b',name:'B'}]},owner);
 const child=h.folder().getFoldersByName('dirty-only').next(),manifest=manifestFile(child);
 const before=JSON.parse(manifest.content).simulationFiles,record=h.ctx.getCase_('dirty-only',owner);h.reads.length=0;
 record.expectedRevision=1;record.name='Renamed';
 const saved=h.ctx.saveCase_(record,owner);assert.equal(saved.revision,2);
 assert.deepEqual(JSON.parse(manifest.content).simulationFiles,before);assert(!h.reads.some(name=>name.includes('simulation-')));
 record.expectedRevision=2;record.simulations[1].name='Changed B';h.reads.length=0;h.ctx.saveCase_(record,owner);
 const after=JSON.parse(manifest.content).simulationFiles;
 assert.equal(after[0].fileName,before[0].fileName);assert.equal(after[1].fileName,before[1].fileName);assert.equal(h.reads.filter(name=>name===before[1].fileName).length,1);assert(!h.reads.includes(before[0].fileName));
 assert.equal(h.ctx.getCase_('dirty-only',owner).simulations[1].name,'Changed B');
});

test('Older manifests gain fingerprints without rewriting unchanged simulation JSON',()=>{
 const h=runtime();h.ctx.createCase_({id:'old-digest',name:'Old'},owner);
 const child=h.folder().getFoldersByName('old-digest').next(),manifest=manifestFile(child),general=JSON.parse(manifest.content);
 const fileName=general.simulationFiles[0].fileName;delete general.simulationFiles[0].digest;manifest.setContent(JSON.stringify(general));
 const record=h.ctx.getCase_('old-digest',owner);record.expectedRevision=1;h.reads.length=0;h.ctx.saveCase_(record,owner);
 const saved=JSON.parse(manifest.content).simulationFiles[0];assert.equal(saved.fileName,fileName);assert.match(saved.digest,/^[a-f0-9]{64}$/);
 assert.equal(h.reads.filter(name=>name===fileName).length,1);
});

test('saving reuses the verified manifest and updates the existing simulation file',()=>{
 const h=runtime();h.ctx.createCase_({id:'fast-save',name:'Original'},owner);
 const record=h.ctx.getCase_('fast-save',owner),child=h.folder().getFoldersByName('fast-save').next();
 const old=JSON.parse(manifestFile(child).content).simulationFiles[0].fileName;
 const lookups=[],lookup=child.getFilesByName;
 child.getFilesByName=name=>{lookups.push(name);return lookup(name);};
 record.expectedRevision=1;record.simulations[0].name='Changed';h.ctx.saveCase_(record,owner);
 assert.equal(lookups.filter(name=>name==='fast-save.case.json').length,1);
 assert.equal(lookups.filter(name=>name===old).length,1);
 assert.equal(h.ctx.getCase_('fast-save',owner).simulations[0].name,'Changed');
});

test('an unchanged digest still verifies the simulation exists and recreates a missing file',()=>{
 const h=runtime();h.ctx.createCase_({id:'missing-file',name:'Original'},owner);
 const record=h.ctx.getCase_('missing-file',owner),child=h.folder().getFoldersByName('missing-file').next();
 const old=JSON.parse(manifestFile(child).content).simulationFiles[0].fileName;
 child.files.get(old).setTrashed(true);record.expectedRevision=1;h.ctx.saveCase_(record,owner);
 assert.notEqual(JSON.parse(manifestFile(child).content).simulationFiles[0].fileName,old);
 assert.equal(h.ctx.getCase_('missing-file',owner).revision,2);
});

function manifestFile(child){return child.files.get(child.getName()+'.case.json')||child.files.get('case.json');}

test('unchanged saves retain separate files and skip manifest and catalog writes',()=>{
 const h=runtime();h.ctx.createCase_({id:'no-op',name:'Stable',simulations:[{id:'a',name:'A'},{id:'b',name:'B'}]},owner);
 const child=h.folder().getFoldersByName('no-op').next(),manifest=manifestFile(child),original=manifest.content;
 const refs=JSON.parse(original).simulationFiles;assert.equal(manifest.name,'no-op.case.json');
 refs.forEach(ref=>{assert.match(ref.fileName,/^[a-z0-9]{1,12}-simulation-0[12]\.json$/);assert(!ref.inline);});
 const record=h.ctx.getCase_('no-op',owner);record.expectedRevision=1;
 const forbidden=()=>{throw Error('Unexpected Drive write');};
 manifest.setContent=forbidden;child.createFile=forbidden;refs.forEach(ref=>child.files.get(ref.fileName).setTrashed=forbidden);
 h.ctx.getWorkspaceFolders_().index.files.get(h.ctx.caseIndexName_(owner)).setContent=forbidden;h.reads.length=0;
 const ack=h.ctx.saveCase(record);assert(ack.ok);assert.equal(ack.data.revision,1);assert.equal(ack.data.updatedAt,record.updatedAt);assert.equal(ack.data.simulations,undefined);
 assert.equal(manifest.content,original);assert(!h.reads.some(n=>n.includes('simulation-')));assert.deepEqual(h.logs,[]);
});

test('old generic manifests and long simulation filenames remain readable and migrate safely',()=>{
 const h=runtime();h.ctx.createCase_({id:'old-names',name:'Old'},owner);
 const child=h.folder().getFoldersByName('old-names').next(),manifest=manifestFile(child),general=JSON.parse(manifest.content);
 const ref=general.simulationFiles[0],file=child.files.get(ref.fileName),oldName='simulation-12345678-abcd-4321-9876-123456789abc.json';
 file.setName(oldName);ref.fileName=oldName;manifest.setContent(JSON.stringify(general));manifest.setName('case.json');
 h.ctx.getWorkspaceFolders_().index.files.get(h.ctx.caseIndexName_(owner)).setTrashed(true);h.refresh();assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].id,'old-names');
 const record=h.ctx.getCase_('old-names',owner);record.expectedRevision=1;h.ctx.saveCase_(record,owner);
 assert.equal(manifest.name,'old-names.case.json');assert.equal(JSON.parse(manifest.content).simulationFiles[0].fileName,oldName);
 assert.equal(h.ctx.getCase_('old-names',owner).revision,1);assert.equal(h.ctx.getCaseCatalog_(owner).cases[0].fileId,manifest.getId());
});

test('existing inline data is preserved across failed and successful migration to separate JSON',()=>{
 const h=runtime();h.ctx.createCase_({id:'inline-legacy',name:'Legacy',simulations:[{id:'a',name:'Original'}]},owner);
 const child=h.folder().getFoldersByName('inline-legacy').next(),manifest=manifestFile(child),general=JSON.parse(manifest.content);
 const simulation=h.ctx.getCase_('inline-legacy',owner).simulations[0];
 child.files.get(general.simulationFiles[0].fileName).setTrashed(true);
 general.storageVersion='case-folder-2';general.simulationFiles=[{id:simulation.id,inline:simulation}];manifest.setContent(JSON.stringify(general));
 const record=h.ctx.getCase_('inline-legacy',owner);record.expectedRevision=1;const before=manifest.content;
 manifest.fail=true;assert.throws(()=>h.ctx.saveCase_(record,owner));assert.equal(manifest.content,before);assert.equal(h.ctx.getCase_('inline-legacy',owner).simulations[0].name,'Original');
 manifest.fail=false;h.ctx.saveCase_(record,owner);const stored=JSON.parse(manifest.content);assert.equal(stored.storageVersion,'case-folder-1');assert(stored.simulationFiles[0].fileName);assert(!stored.simulationFiles[0].inline);
 assert.deepEqual(JSON.parse(JSON.stringify(h.ctx.getCase_('inline-legacy',owner).simulations)),JSON.parse(JSON.stringify(record.simulations)));
 assert.doesNotThrow(()=>h.ctx.saveCase_(record,owner),'an idempotent retry may use the earlier revision');
});

test('changed simulations retain file identity, unchanged simulations are not read or written, and no replacement files are created',()=>{
 const h=runtime();h.ctx.createCase_({id:'in-place',name:'Case',simulations:[{id:'a',name:'A'},{id:'b',name:'B'}]},owner);
 const child=h.folder().getFoldersByName('in-place').next(),manifest=manifestFile(child),refs=JSON.parse(manifest.content).simulationFiles;
 const a=child.files.get(refs[0].fileName),b=child.files.get(refs[1].fileName),originalId=a.getId(),originalB=b.content;
 const record=h.ctx.getCase_('in-place',owner);record.expectedRevision=1;record.simulations[0].name='Updated';
 child.createFile=()=>{throw Error('Do not create replacement files');};a.setTrashed=b.setTrashed=()=>{throw Error('Do not retire existing files');};
 b.setContent=()=>{throw Error('Unchanged simulation must not be written');};h.reads.length=0;
 h.ctx.saveCase_(record,owner);assert.equal(a.getId(),originalId);assert.equal(b.content,originalB);
 assert.deepEqual(JSON.parse(manifest.content).simulationFiles.map(r=>r.fileName),refs.map(r=>r.fileName));
 assert.equal(h.reads.filter(name=>name===refs[0].fileName).length,1);assert.equal(h.reads.filter(name=>name===refs[1].fileName).length,0);
 assert.equal(h.ctx.getCase_('in-place',owner).simulations[0].name,'Updated');
});
test('a later simulation write failure restores previously updated simulation contents and retains the old manifest revision',()=>{
 const h=runtime();h.ctx.createCase_({id:'rollback-write',name:'Case',simulations:[{id:'a',name:'A'},{id:'b',name:'B'}]},owner);
 const child=h.folder().getFoldersByName('rollback-write').next(),manifest=manifestFile(child),refs=JSON.parse(manifest.content).simulationFiles;
 const a=child.files.get(refs[0].fileName),b=child.files.get(refs[1].fileName),original=a.content,header=manifest.content;
 const record=h.ctx.getCase_('rollback-write',owner);record.expectedRevision=1;record.simulations.forEach(s=>s.name+=' changed');
 const write=b.setContent;let failed=false;b.setContent=value=>{if(!failed){failed=true;throw Error('Write failed');}write(value);};
 assert.throws(()=>h.ctx.saveCase_(record,owner),e=>e.simulatorError.code==='CASE_SAVE_FAILED');assert.equal(a.content,original);assert.equal(manifest.content,header);
 assert.equal(h.ctx.getCase_('rollback-write',owner).revision,1);assert.equal(h.ctx.getCase_('rollback-write',owner).simulations[0].name,'A');
});

test('complete gallery export reads an owned case without migrating legacy files or writing to Drive',()=>{
 const h=runtime(),legacy=h.seed('export-legacy'),before=h.folder().files.size;
 const response=h.ctx.getCompleteCaseForExport('export-legacy');assert(response.ok);assert.equal(response.data.simulations.length,1);assert(response.data.simulations[0].results.largeReplay);
 assert.equal(legacy.trashed,false);assert.equal(h.folder().files.size,before);assert.equal(h.folder().getFolders().hasNext(),false);
 h.seed('foreign-export','someone@example.test');assert.equal(h.ctx.getCompleteCaseForExport('foreign-export').ok,false);
});


test('archiving persists across catalog refresh, preserves case files and is reversible',()=>{
 const h=runtime(),legacy=h.seed('archive-legacy');
 const before=JSON.parse(legacy.content);h.refresh();
 const response=h.ctx.setCaseArchived('archive-legacy',true);
 assert(response.ok);assert.equal(response.data.archived,true);assert.equal(response.data.revision,2);
 const after=JSON.parse(legacy.content);
 assert.deepEqual(after.simulations,before.simulations);assert.equal(after.updatedAt,before.updatedAt);assert(!legacy.trashed);
 assert.equal(h.ctx.getBootstrap().data.cases[0].archived,true);assert.equal(h.refresh().cases[0].archived,true);
 assert.equal(h.ctx.setCaseArchived('archive-legacy',true).data.revision,2);
 assert.equal(h.ctx.setCaseArchived('archive-legacy','true').ok,false);
 assert.throws(()=>h.ctx.setCaseArchived_('archive-legacy',false,{email:'other@example.test'}),e=>e.simulatorError.code==='CASE_NOT_FOUND');
 const draft=h.ctx.getCase_('archive-legacy',owner);draft.archived=false;draft.expectedRevision=1;
 assert.throws(()=>h.ctx.saveCase_(draft,owner),e=>e.simulatorError.code==='CASE_ARCHIVED');
 assert.equal(h.ctx.getWorkspaceFolders_().archived.files.get(legacy.name),legacy);
 const restored=h.ctx.setCaseArchived('archive-legacy',false);
 assert(restored.ok);assert.equal(restored.data.archived,false);
 assert.equal(h.folder().files.get(legacy.name),legacy);
 assert.equal(h.refresh().cases[0].archived,false);
});

test('case workspace mode is owned metadata and survives independent opens and ordinary saves',()=>{
 const h=runtime();
 h.ctx.createCase_({id:'mode-a',name:'A',metadata:{workspaceMode:'MINIMAL'},simulations:[{id:'a',name:'A',results:{marker:'original'}}]},owner);
 h.ctx.createCase_({id:'mode-b',name:'B',metadata:{workspaceMode:'ADVANCE'}},owner);
 const folder=h.folder().getFoldersByName('mode-a').next(),manifest=manifestFile(folder);
 const before=JSON.parse(manifest.content),simulation=folder.files.get(before.simulationFiles[0].fileName),original=simulation.content;
 const stale=h.ctx.getCase_('mode-a',owner);
 const changed=h.ctx.setCaseWorkspaceMode('mode-a','STANDARD');assert(changed.ok);assert.equal(changed.data.workspaceMode,'BASIC');
 assert.equal(JSON.parse(manifest.content).updatedAt,before.updatedAt);assert.equal(simulation.content,original);
 assert.equal(h.ctx.getCase('mode-a','ADVANCE').data.metadata.workspaceMode,'BASIC');
 assert.equal(h.ctx.getCase('mode-b','MINIMAL').data.metadata.workspaceMode,'ADVANCE');
 stale.metadata.workspaceMode='MINIMAL';const saved=h.ctx.saveCase_(stale,owner);assert.equal(saved.metadata.workspaceMode,'BASIC');
 assert.throws(()=>h.ctx.setCaseWorkspaceMode_('mode-a','ADVANCE',{email:'other@example.test'},false),e=>e.simulatorError.code==='CASE_NOT_FOUND');
 h.seed('old-mode');assert.equal(h.ctx.getCase('old-mode','MINIMAL').data.metadata.workspaceMode,'MINIMAL');assert.equal(h.ctx.getCase('old-mode','ADVANCE').data.metadata.workspaceMode,'MINIMAL');
});


test('refresh migrates owned legacy folders by archived state and keeps simulation file IDs across moves',()=>{
 const h=runtime(),roots=h.ctx.getWorkspaceFolders_();
 for(const [id,archived] of [['active-old',false],['archived-old',true]]){
   h.ctx.createCase_({id,name:id},owner);
   const child=roots.cases.getFoldersByName(id).next(),manifest=manifestFile(child);
   const contents=JSON.parse(manifest.content);contents.archived=archived;manifest.setContent(JSON.stringify(contents));
   child.moveTo(roots.legacy);
 }
 const foreign=roots.legacy.createFolder('foreign');
 foreign.createFile('foreign.case.json',JSON.stringify({id:'foreign',name:'Foreign',ownerEmail:'another@example.test'}));
 h.reads.length=0;
 assert.equal(h.refresh().cases.length,2);
 assert(!h.reads.some(name=>name.includes('-simulation-')));
 assert(roots.legacy.getFoldersByName('foreign').hasNext());
 assert(roots.cases.getFoldersByName('active-old').hasNext());
 const child=roots.archived.getFoldersByName('archived-old').next(),manifest=manifestFile(child);
 const sim=child.files.get(JSON.parse(manifest.content).simulationFiles[0].fileName);
 assert(h.ctx.getCase_('archived-old',owner).archived);
 assert(h.ctx.setCaseArchived('archived-old',false).ok);
 assert.equal(roots.cases.getFoldersByName('archived-old').next(),child);
 assert(h.ctx.setCaseArchived('archived-old',true).ok);
 assert.equal(roots.archived.getFoldersByName('archived-old').next(),child);
 assert.equal(child.files.get(sim.name),sim);
 assert.equal(h.refresh().cases.filter(c=>c.archived).length,1);
});

test('a failed legacy move can be opened and retried; a failed archive write restores the parent',()=>{
 const h=runtime(),roots=h.ctx.getWorkspaceFolders_();
 const old=h.seed('retry');old.moveTo(roots.legacy);
 const move=old.moveTo;
 old.moveTo=()=>{throw Error('Drive unavailable');};
 assert.equal(h.refresh().cases.length,1);
 assert.equal(h.ctx.getCase_('retry',owner).id,'retry');
 old.moveTo=move;h.refresh();
 assert.equal(roots.cases.files.get(old.name),old);
 old.fail=true;
 assert.throws(()=>h.ctx.setCaseArchived_('retry',true,owner));
 assert.equal(roots.cases.files.get(old.name),old);
 assert.equal(roots.archived.files.size,0);
});
