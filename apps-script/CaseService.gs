function createCase_(request, user) { return withCaseWriteLock_(function(){return createCaseUnlocked_(request,user);}); }
function createCaseUnlocked_(request, user) {
  var caseData = createNewCaseRecord_(request, user);
  var folders = getWorkspaceFolders_();
  if ([folders.cases,folders.archived].some(root=>root&&caseIdExists_(root,caseData.id))) {
    throw createSimulatorError_('CASE_ALREADY_EXISTS', 'A case with this identifier already exists.');
  }
  var file = persistCaseRecord_(caseData, null);
  if(typeof updateCaseIndex_==='function')updateCaseIndex_(caseData,file,user);
  return toCaseSummary_(caseData, file);
}

function caseIdExists_(root,id){
  return root.getFoldersByName(id).hasNext();
}

function cloneCase_(caseId, user) {
  var source = getCase_(caseId, user);
  var copy = JSON.parse(JSON.stringify(source));
  delete copy.id;
  delete copy.createdAt;
  delete copy.updatedAt;
  delete copy.revision;
  copy.name = __ST_TEXT__('casegallery.copy_prefix') + source.name;
  copy.metadata = copy.metadata || {};
  copy.metadata.clonedFromCaseId = source.id;
  copy.metadata.clonedFromCaseName = source.name;
  return createCase_(copy, user);
}

// Use the same per-user lock as Drive writes. Cases are owner-scoped.
function caseEditStore_(){return PropertiesService.getUserProperties();}
function caseEditKey_(id){return 'lineLabEditLease.'+id;}
function caseEditLease_(id){return JSON.parse(caseEditStore_().getProperty(caseEditKey_(id))||'null');}
function writeCaseLease_(id,token){
  caseEditStore_().setProperty(caseEditKey_(id),JSON.stringify({token:token,until:Date.now()+120000}));
}
function requireCaseEditor_(id,token){
  var lease=caseEditLease_(id);
  if(!token||!lease||lease.token!==token)throw createSimulatorError_('CASE_CONFLICT','Esta ventana ya no tiene el permiso de edición. Conserva tu borrador y vuelve a abrir el caso.');
  // A sleeping editor may resume only while its token has not been superseded.
  writeCaseLease_(id,token);
}
function requireCaseFree_(id){
  var lease=caseEditLease_(id);
  if(lease&&lease.until>Date.now())throw createSimulatorError_('CASE_BUSY','Cierra el caso en la ventana que lo está editando antes de continuar.');
  if(lease)caseEditStore_().deleteProperty(caseEditKey_(id));
}
function openCaseEditor_(id,mode,user,previous){
  return withCaseWriteLock_(function(){
    var record=getCase_(id,user);
    if(record.archived)return {record:record,access:'ARCHIVED'};
    var lease=caseEditLease_(id);
    if(lease&&lease.until>Date.now()&&lease.token!==previous)return {record:record,access:'READ_ONLY'};
    if(!normalizeWorkspaceMode_(record.metadata?.workspaceMode)&&normalizeWorkspaceMode_(mode)){
      var saved=setCaseWorkspaceModeUnlocked_(id,mode,user,true);
      record.metadata=Object.assign({},record.metadata,{workspaceMode:saved.workspaceMode});record.revision=saved.revision;
    }
    // Reclaim abandoned properties from other cases after a day.
    var store=caseEditStore_(),properties=store.getProperties(),cutoff=Date.now()-86400000;
    Object.keys(properties).filter(function(key){return key.indexOf('lineLabEditLease.')===0;}).forEach(function(key){
      if(JSON.parse(properties[key]).until<cutoff)store.deleteProperty(key);
    });
    var token=Utilities.getUuid();
    writeCaseLease_(id,token);
    return {record:record,access:'EDIT',token:token};
  });
}
function getCase_(caseId, user) {
  var owned=getOwnedCaseFile_(caseId,user),record=ensureCaseSimulations_(owned.caseData);
  if(typeof applyPreparedDemoResults_==='function')applyPreparedDemoResults_(record);
  return record;
}

// Move the existing Drive item so simulation references and timestamps survive.
function setCaseArchived_(caseId, archived, user) {
  if(typeof archived!=='boolean')throw createSimulatorError_('INVALID_CASE','Choose a valid archive state.');
  return withCaseWriteLock_(function(){
    requireCaseFree_(caseId);
    var owned=getOwnedCaseFile_(caseId,user,true),record=owned.caseData;
    var roots=getWorkspaceFolders_(),target=archived?roots.archived:roots.cases;
    var item=owned.folder,moved=owned.root!==target;
    if(moved){
      if(caseIdExists_(target,record.id))throw createSimulatorError_('CASE_CONFLICT','A case with this identifier already exists in the destination.');
      item.moveTo(target);
    }
    if((record.archived===true)!==archived||moved){
      record.archived=archived;
      record.revision=Number(record.revision||1)+1;
      try{owned.file.setContent(JSON.stringify(record));}
      catch(error){if(moved)item.moveTo(owned.root);throw error;}
    }
    if(typeof updateCaseIndex_==='function')updateCaseIndex_(record,owned.file,user,false);
    return toCaseSummary_(record,owned.file);
  });
}
// Presentation mode is case metadata. Update only the owned manifest; do not
// rewrite simulation files, invalidate results or modify the last-edit date.
function normalizeWorkspaceMode_(value){
  return value==='MINIMAL'?'MINIMAL':value==='BASIC'||value==='STANDARD'?'BASIC':value==='ADVANCE'||value==='ADVANCED'?'ADVANCE':null;
}
function setCaseWorkspaceMode_(caseId,mode,user,onlyIfMissing,token){
  return withCaseWriteLock_(function(){
    requireCaseEditor_(caseId,token);
    return setCaseWorkspaceModeUnlocked_(caseId,mode,user,onlyIfMissing);
  });
}
function setCaseWorkspaceModeUnlocked_(caseId,mode,user,onlyIfMissing){
  mode=normalizeWorkspaceMode_(mode);
  if(!mode)throw createSimulatorError_('INVALID_CASE','Invalid interface mode.');
  var owned=getOwnedCaseFile_(caseId,user,true),record=owned.caseData;
  record.metadata=normalizeCaseMetadata_(record.metadata);
  var current=normalizeWorkspaceMode_(record.metadata.workspaceMode);
  if(record.archived&&!onlyIfMissing)requireEditableCase_(record);
  if(!record.archived&&(!current||!onlyIfMissing&&current!==mode)){
    record.metadata.workspaceMode=mode;
    record.revision=Number(record.revision||1)+1;
    owned.file.setContent(JSON.stringify(record));
    if(typeof updateCaseIndex_==='function')updateCaseIndex_(record,owned.file,user,false);
  }
  return {id:record.id,workspaceMode:normalizeWorkspaceMode_(record.metadata.workspaceMode),revision:record.revision,updatedAt:record.updatedAt};
}
function requireEditableCase_(record){
  if(record.archived===true)throw createSimulatorError_('CASE_ARCHIVED','Unarchive this case before making changes.');
}
function deleteCase_(caseId, user) { return withCaseWriteLock_(function(){return deleteCaseUnlocked_(caseId,user);}); }
function deleteCaseUnlocked_(caseId, user) {
  requireCaseFree_(caseId);
  var owned = getOwnedCaseFile_(caseId, user, true);
  requireEditableCase_(owned.caseData);
  var summary = { id: owned.caseData.id, name: owned.caseData.name };
  owned.folder.setTrashed(true);
  if(typeof updateCaseIndex_==='function')updateCaseIndex_(owned.caseData,owned.file,user,true);
  return summary;
}

function withCaseWriteLock_(action) {
  var lock=LockService.getUserLock();
  if(!lock.tryLock(10000))throw createSimulatorError_('CASE_BUSY','Another save is in progress. Try again.');
  try{return action();}finally{lock.releaseLock();}
}
function saveCase_(request,user,token){return withCaseWriteLock_(function(){requireCaseEditor_(request?.id,token);return saveCaseUnlocked_(request,user);});}
function saveCaseUnlocked_(request, user) {
  if (!request || typeof request !== 'object') {
    throw createSimulatorError_('INVALID_CASE', 'The case must be an object.');
  }

  var stage='READ';
  try {
  // Full editor requests already contain simulations; read only the manifest.
  var owned = getOwnedCaseFile_(request.id, user, Array.isArray(request.simulations));
  var current = owned.caseData;
  requireEditableCase_(current);
  if(request.expectedRevision==null||Number(request.expectedRevision)!==Number(current.revision))throw createSimulatorError_('CASE_CONFLICT','El caso cambió desde que abriste el borrador. Exporta tu copia antes de recargar.');

  stage='NORMALIZE';
  var next = buildUpdatedCase_(request, current, user);
  stage='WRITE';
  owned.file = persistCaseRecord_(next, owned);
  if(!owned.unchanged&&typeof updateCaseIndex_==='function')updateCaseIndex_(next,owned.file,user);
  return next;
  }catch(error){
    if(error&&error.simulatorError)throw error;
    var reference='SAVE-'+new Date().getTime().toString(36);
    console.error(JSON.stringify({event:'CASE_SAVE_FAILURE',reference:reference,stage:stage,type:error?.name||'Error'}));
    throw createSimulatorError_('CASE_SAVE_FAILED','The case could not be saved at stage '+stage+'. Your draft is retained. Retry or reopen after exporting your data. Reference: '+reference);
  }
}

function createNewCaseRecord_(request, user) {
  if (!request || typeof request !== 'object') {
    throw createSimulatorError_('INVALID_CASE', 'The case must be an object.');
  }

  var name = requireCaseName_(request.name);
  var id = request.id ? requireCaseId_(request.id) : generateCaseId_(name);
  var equipment = normalizeEquipmentList_(request.equipment || []);
  var simulations = normalizeSimulations_(request.simulations, equipment, request.engineConfig);
  var now = new Date().toISOString();
  return {
    schemaVersion: '1.0',
    id: id,
    name: name,
    unitOfFlow: normalizeUnitOfFlow_(request.unitOfFlow),
    equipment: equipment,
    engineConfig: normalizeObject_(request.engineConfig),
    simulations: simulations,
    activeSimulationId: simulations.some(function(sim){return sim.id===request.activeSimulationId;})?request.activeSimulationId:simulations[0].id,
    metadata: normalizeCaseMetadata_(request.metadata),
    stateIds: normalizeStringList_(request.stateIds),
    ownerEmail: user.email,
    archived: false,
    revision: 1,
    createdAt: now,
    updatedAt: now
  };
}

function buildUpdatedCase_(request, current, user) {
  var activeEquipment = normalizeEquipmentList_(request.equipment);
  var simulations = normalizeSimulations_(request.simulations, activeEquipment, request.engineConfig);
  return {
    schemaVersion: current.schemaVersion || '1.0',
    id: current.id,
    name: requireCaseName_(request.name),
    unitOfFlow: normalizeUnitOfFlow_(request.unitOfFlow),
    equipment: activeEquipment,
    engineConfig: normalizeObject_(request.engineConfig || current.engineConfig),
    simulations: simulations,
    activeSimulationId: simulations.some(function(sim){return sim.id===request.activeSimulationId;})?request.activeSimulationId:simulations[0].id,
    // Mode has its own manifest update; a stale ordinary editor save must not undo it.
    metadata: Object.assign({},request.metadata === undefined ? normalizeCaseMetadata_(current.metadata) : normalizeCaseMetadata_(request.metadata),normalizeWorkspaceMode_(current.metadata?.workspaceMode)?{workspaceMode:normalizeWorkspaceMode_(current.metadata.workspaceMode)}:{}),
    stateIds: normalizeStringList_(current.stateIds),
    ownerEmail: user.email,
    // Ordinary saves, including stale drafts, cannot change archive state.
    archived: current.archived===true,
    revision: Number(current.revision || 0) + 1,
    createdAt: current.createdAt,
    updatedAt: new Date().toISOString()
  };
}

function ensureCaseSimulations_(caseData) {
  if (Array.isArray(caseData.simulations) && caseData.simulations.length) return caseData;
  var next = JSON.parse(JSON.stringify(caseData));
  next.simulations = normalizeSimulations_(null, next.equipment || [], next.engineConfig || {});
  return next;
}

function normalizeSimulations_(simulations, fallbackEquipment, fallbackConfig) {
  if(Array.isArray(simulations)&&!simulations.length)throw createSimulatorError_('INVALID_CASE','Keep at least one simulation in a case.');
  var ids={};
  var source = Array.isArray(simulations) && simulations.length ? simulations : [{
    id: 'simulation-a', name: 'Baseline', equipment: fallbackEquipment || [],
    dynamicConfig: normalizeObject_(fallbackConfig), results: null
  }];
  return source.map(function(simulation, index) {
    if(simulation.id&&ids[simulation.id])throw createSimulatorError_('INVALID_CASE','Simulation identifiers must be unique.');
    if(simulation.id)ids[simulation.id]=true;
    var simulationEquipment = normalizeEquipmentList_(simulation.equipment === undefined ? fallbackEquipment : simulation.equipment || []);
    return {
      id: typeof simulation.id === 'string' && simulation.id ? simulation.id : generateSimulationId_(index),
      name: typeof simulation.name === 'string' && simulation.name ? simulation.name.slice(0, 120) : (index === 0 ? 'Baseline' : 'Simulation ' + simulationLetter_(index)),
      equipment: simulationEquipment,
      dynamicConfig: normalizeObject_(simulation.dynamicConfig),
      playbackRate: [0.2,0.5,1,2,5,10,20,50,100,200,500,1000,2000,5000,10000,20000,50000,1000000].includes(Number(simulation.playbackRate))?Number(simulation.playbackRate):1,
      results: simulation.results == null ? null : normalizeObject_(simulation.results),
      ...(simulation.simulation2d==null?{}:{simulation2d:normalizeObject_(simulation.simulation2d)}),
      scenario: normalizeObject_(simulation.scenario),
      whatIf: normalizeObject_(simulation.whatIf),
      sourceImport: normalizeObject_(simulation.sourceImport),
      geminiHistory: normalizeGeminiConversation_(simulation.geminiHistory),
      clonedFromSimulationId: typeof simulation.clonedFromSimulationId === 'string' ? simulation.clonedFromSimulationId : null,
      createdAt: typeof simulation.createdAt === 'string' ? simulation.createdAt : new Date().toISOString(),
      updatedAt: typeof simulation.updatedAt === 'string' ? simulation.updatedAt : new Date().toISOString()
    };
  });
}

// Keep presentation nodes and draft/reveal flags out of persisted conversations.
function normalizeGeminiConversation_(history) {
  if(history===undefined)return [];
  if(!Array.isArray(history))throw createSimulatorError_('INVALID_CASE','Gemini history must be a list.');
  return history.map(function(message){
    if(!message||!['user','model'].includes(message.role)||typeof message.text!=='string')throw createSimulatorError_('INVALID_CASE','Gemini history contains an invalid message.');
    return {role:message.role,text:message.text,scope:message.scope==='GENERAL'?'GENERAL':'CASE',createdAt:typeof message.createdAt==='string'?message.createdAt:undefined,
      proposals:message.role==='model'&&Array.isArray(message.proposals)?JSON.parse(JSON.stringify(message.proposals)):[],
      context:message.role==='model'&&message.context?normalizeObject_(message.context):undefined,historyOmitted:Number.isFinite(message.historyOmitted)?message.historyOmitted:0};
  });
}

function generateSimulationId_(index) { return 'simulation-' + simulationLetter_(index).toLowerCase() + '-' + new Date().getTime(); }
function simulationLetter_(index) { return String.fromCharCode(65 + index); }

function getOwnedCaseFile_(caseId, user, metadataOnly) {
  var normalizedId = requireCaseId_(caseId);
  var roots=getWorkspaceFolders_();
  for(var key of ['cases','archived']){
    var root=roots[key];
    if(!root)continue;
    var found=readOwnedCaseAt_(root,normalizedId,user,metadataOnly,key);
    if(found)return found;
  }
  throw createSimulatorError_('CASE_NOT_FOUND','The requested Case could not be found.');
}

function readOwnedCaseAt_(root,normalizedId,user,metadataOnly,key){
  var folders=root.getFoldersByName(normalizedId);
  if(!folders.hasNext())return null;
  var folder=folders.next(),manifest=findCaseManifest_(folder,normalizedId);
  if(!manifest)return null;
  var record=tryReadCaseFile_(manifest);
  if(!record||record.id!==normalizedId||record.ownerEmail!==user.email)throw createSimulatorError_('CASE_NOT_FOUND','The requested Case could not be found.');
  record.archived=key==='archived';
  if(record.storageVersion!=='case-folder-1'||!Array.isArray(record.simulationFiles))throw createSimulatorError_('INVALID_CASE','The case manifest is invalid.');
  if(metadataOnly)return {root:root,file:manifest,folder:folder,caseData:record};
  var references=record.simulationFiles;
  record.simulations=references.map(function(entry){
    if(!entry||!/^(?:simulation-[a-z0-9-]+|[a-z0-9]{1,12}-simulation-[0-9]+)\.json$/i.test(entry.fileName))throw createSimulatorError_('INVALID_CASE','The simulation manifest is invalid.');
    var matches=folder.getFilesByName(entry.fileName),simulation=matches.hasNext()?tryReadCaseFile_(matches.next()):null;
    if(!simulation||simulation.id!==entry.id)throw createSimulatorError_('INVALID_CASE','A saved simulation could not be read.');
    return simulation;
  });
  // Storage references stay server-side; inline data must not be sent twice.
  delete record.simulationFiles;
  return {root:root,file:manifest,folder:folder,caseData:record,simulationFiles:references};
}

// Prefer identified manifests, while continuing to open existing folders.
function caseManifestName_(id){return id+'.case.json';}
function findCaseManifest_(folder,id){
  var names=[caseManifestName_(id),'case.json'];
  for(var i=0;i<names.length;i++){var matches=folder.getFilesByName(names[i]);if(matches.hasNext())return matches.next();}
  return null;
}
function caseStorageComparable_(record,refs){
  var value={};
  ['schemaVersion','id','name','unitOfFlow','equipment','engineConfig','activeSimulationId','metadata','stateIds','ownerEmail','createdAt'].forEach(function(key){value[key]=record[key];});
  value.archived=record.archived===true;
  value.simulationFiles=refs;
  function canonical(item){if(Array.isArray(item))return item.map(canonical);if(item&&typeof item==='object'){var result={};Object.keys(item).sort().forEach(function(key){result[key]=canonical(item[key]);});return result;}return item;}
  return JSON.stringify(canonical(value));
}

// Reuse each simulation file. Skip matching digests; retain changed contents
// in request memory for best-effort rollback if a later write fails.
function persistCaseRecord_(record,owned) {
  if(owned)requireEditableCase_(owned.caseData);
  var folder=owned&&owned.folder;
  if(!folder){var root=getWorkspaceFolders_().cases,matches=root.getFoldersByName(record.id);folder=matches.hasNext()?matches.next():root.createFolder(record.id);}
  var previous=owned?owned.simulationFiles||owned.caseData.simulationFiles||[]:[],staged=[],updated=[],refs=[];
  var previousById=new Map(previous.map(function(entry){return [entry.id,entry];})),usedNames=new Set(previous.map(function(entry){return entry.fileName;})),storedFiles;
  var externalCount=previous.filter(function(entry){return !!entry.fileName;}).length;
  function storedFile(name){
    if(!name)return null;
    if(externalCount<2){var matches=folder.getFilesByName(name);return matches.hasNext()?matches.next():null;}
    if(!storedFiles){storedFiles=new Map();var files=folder.getFiles();while(files.hasNext()){var file=files.next(),fileName=file.getName();if(!storedFiles.has(fileName))storedFiles.set(fileName,file);}}
    return storedFiles.get(name)||null;
  }
  var manifest=owned?owned.file:findCaseManifest_(folder,record.id);
  if(manifest&&!owned)throw createSimulatorError_('CASE_CONFLICT','A case folder already contains a saved case. Reload before saving.');
  try {
    record.simulations.forEach(function(simulation,index){
      var json=JSON.stringify(simulation),digest=simulationContentDigest_(json),old=previousById.get(simulation.id);
      var oldFile=old&&old.fileName?storedFile(old.fileName):null;
      if(oldFile&&old.digest&&digest&&old.digest===digest){refs.push({id:old.id,fileName:old.fileName,digest:digest});return;}
      var large=json.length>Math.floor(8*1024*1024/3)&&Utilities.newBlob(json).getBytes().length>8*1024*1024;
      if(oldFile&&!large&&!(oldFile.getSize?.()>8*1024*1024)){
        var original=oldFile.getBlob().getDataAsString();
        if(original!==json){updated.push({file:oldFile,content:original});oldFile.setContent(json);}
        refs.push({id:simulation.id,fileName:old.fileName,digest:digest});return;
      }
      var name;
      do{name=Utilities.getUuid().replace(/-/g,'').slice(0,12)+'-simulation-'+String(index+1).padStart(2,'0')+'.json';}while(usedNames.has(name));
      usedNames.add(name);staged.push(large?folder.createFile(Utilities.newBlob(json,MimeType.PLAIN_TEXT,name)):folder.createFile(name,json,MimeType.PLAIN_TEXT));refs.push({id:simulation.id,fileName:name,digest:digest});
    });
    var unchanged=manifest&&owned&&caseStorageComparable_(record,refs)===caseStorageComparable_(owned.caseData,previous);
    if(unchanged){record.revision=owned.caseData.revision;record.updatedAt=owned.caseData.updatedAt;owned.unchanged=true;}
    else{
      var general=Object.assign({},record,{storageVersion:'case-folder-1',simulationFiles:refs});delete general.simulations;
      var json=JSON.stringify(general);
      if(manifest)manifest.setContent(json);else manifest=folder.createFile(caseManifestName_(record.id),json,MimeType.PLAIN_TEXT);
    }
  }catch(error){
    updated.slice().reverse().forEach(function(item){try{item.file.setContent(item.content);}catch(rollbackError){console.error(JSON.stringify({event:'CASE_STORAGE_ROLLBACK_FAILED',type:rollbackError.name||'Error'}));}});
    staged.forEach(function(file){try{file.setTrashed(true);}catch(ignore){}});throw error;
  }
  try {
    var retained=new Set(refs.map(function(entry){return entry.fileName;}));
    previous.forEach(function(entry){if(entry.fileName&&!retained.has(entry.fileName)){var file=storedFile(entry.fileName);if(file)file.setTrashed(true);}});
  }catch(error){console.error(JSON.stringify({event:'CASE_STORAGE_CLEANUP_FAILED',type:error.name||'Error'}));}
  return manifest;
}

// SHA-256 fingerprints avoid downloading unchanged simulation files on Save.
function simulationContentDigest_(json) {
  if(typeof Utilities.computeDigest!=='function')return null;
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,json,Utilities.Charset.UTF_8).map(function(byte){return ('0'+((byte+256)%256).toString(16)).slice(-2);}).join('');
}

function requireCaseId_(id) {
  if (typeof id !== 'string' || !/^[a-z0-9-]+$/i.test(id)) {
    throw createSimulatorError_('INVALID_CASE', 'Case id must contain only letters, numbers, and hyphens.');
  }
  return id;
}

function requireCaseName_(name) {
  if (typeof name !== 'string' || !name.trim()) {
    throw createSimulatorError_('INVALID_CASE', 'Case name is required.');
  }
  return name.trim();
}

function normalizeUnitOfFlow_(unitOfFlow) {
  return typeof unitOfFlow === 'string' && unitOfFlow.trim() ? unitOfFlow.trim() : 'units';
}

function normalizeEquipmentList_(equipment) {
  if (!Array.isArray(equipment)) {
    throw createSimulatorError_('INVALID_CASE', 'equipment must be an array.');
  }

  var seenIds = {};
  return equipment.map(function(unit, index) {
    var path = 'equipment[' + index + ']';
    if (!unit || typeof unit !== 'object') {
      throw createSimulatorError_('INVALID_CASE', path + ' must be an object.');
    }
    var id = requireEquipmentId_(unit.id, path);
    if (seenIds[id]) throw createSimulatorError_('INVALID_CASE', path + '.id must be unique.');
    seenIds[id] = true;
    if (supportedEquipmentTypes_().indexOf(unit.type) === -1) {
      throw createSimulatorError_('INVALID_CASE', path + '.type is not supported.');
    }
    if (typeof unit.name !== 'string' || !unit.name.trim()) {
      throw createSimulatorError_('INVALID_CASE', path + '.name is required.');
    }
    if(unit.unitOfFlow!==undefined&&(typeof unit.unitOfFlow!=='string'||unit.unitOfFlow.trim().length>40)){
      throw createSimulatorError_('INVALID_CASE', path + '.unitOfFlow must be text of at most 40 characters.');
    }
    var incompleteImport=unit.nominalRatePerSecond===null&&unit.characteristics?.importedMissingNominalRate===true;
    if (!incompleteImport&&!isPositiveFiniteNumber_(unit.nominalRatePerSecond)) {
      throw createSimulatorError_('INVALID_CASE', path + '.nominalRatePerSecond must be greater than zero.');
    }
    if (['AUTO', 'MANUAL', 'PAUSE', 'STOP'].indexOf(unit.initialMode) === -1) {
      throw createSimulatorError_('INVALID_CASE', path + '.initialMode is not supported.');
    }
    return {
      id: id,
      type: unit.type,
      name: unit.name.trim(),
      unitOfFlow: unit.unitOfFlow?.trim()||undefined,
      nominalRatePerSecond: incompleteImport?null:Number(unit.nominalRatePerSecond),
      initialMode: unit.initialMode,
      characteristics: normalizeObject_(unit.characteristics),
      noiseProfile: normalizeObject_(unit.noiseProfile),
      processData: normalizeProcessData_(unit.processData)
    };
  });
}

function supportedEquipmentTypes_() {
  return ['BLOWER', 'BLOWMOLDER', 'CONVEYOR', 'PACEMAKER', 'PUCKER', 'FILLER', 'CAPPER', 'FEEDER', 'DEPUCKER', 'SLEEVER', 'CASE_PACKER', 'PALLETIZER', 'CUSTOM'];
}

function normalizeProcessData_(processData) {
  if (processData === undefined) return {};
  if (!processData || typeof processData !== 'object' || Array.isArray(processData)) {
    throw createSimulatorError_('INVALID_CASE', 'processData must be an object when provided.');
  }
  return processData;
}

function normalizeCaseMetadata_(metadata) {
  if (metadata === undefined) return {};
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw createSimulatorError_('INVALID_CASE', 'metadata must be an object when provided.');
  }
  return metadata;
}

function requireEquipmentId_(id, path) {
  if (typeof id !== 'string' || !/^[a-z0-9-]+$/i.test(id)) {
    throw createSimulatorError_('INVALID_CASE', path + '.id must contain only letters, numbers, and hyphens.');
  }
  return id;
}

function normalizeObject_(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function normalizeStringList_(value) {
  return Array.isArray(value) ? value.filter(function(item) { return typeof item === 'string'; }) : [];
}

function isPositiveFiniteNumber_(value) {
  return typeof value === 'number' && isFinite(value) && value > 0;
}

function generateCaseId_(name) {
  var base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'case';
  return base + '-' + new Date().getTime();
}

function tryReadCaseFile_(file) {
  try {
    return JSON.parse(file.getBlob().getDataAsString());
  } catch (error) {
    return null;
  }
}

function toCaseSummary_(caseData, file) {
  var metadata = caseData.metadata && typeof caseData.metadata === 'object' && !Array.isArray(caseData.metadata) ? caseData.metadata : {};
  return {
    id: caseData.id,
    name: caseData.name,
    caseAppearance: typeof metadata.caseAppearance?.accent==='string'&&typeof metadata.caseAppearance?.secondaryAccent==='string'
      ? {accent:metadata.caseAppearance.accent,secondaryAccent:metadata.caseAppearance.secondaryAccent}:null,
    equipmentCount: Array.isArray(caseData.equipment) ? caseData.equipment.length : 0,
    isSimulationReady: Array.isArray(caseData.equipment) && caseData.equipment.length >= 2,
    archived: caseData.archived===true,
    revision: Number(caseData.revision || 1),
    updatedAt: caseData.updatedAt,
    fileId: file.getId(),
    dataClassification: typeof metadata.dataClassification === 'string' ? metadata.dataClassification : null
  };
}
