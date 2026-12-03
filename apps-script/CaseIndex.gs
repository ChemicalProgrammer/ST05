// Rebuildable catalog of case folder manifests.
var ST_CASE_INDEX_LIMITS = {maxReadsPerBatch:8,maxBatchMs:4000};

function caseIndexName_(user) { return 'cases-index-'+encodeURIComponent(user.email.toLowerCase())+'.json'; }
function readCaseIndex_(folder,user) {
  var files=folder.getFilesByName(caseIndexName_(user)),file=files.hasNext()?files.next():null;
  var data=file?tryReadCaseFile_(file):null;
  if(!data||data.schemaVersion!=='case-index-3'||data.ownerEmail!==user.email||!Array.isArray(data.entries)||!data.entries.every(function(e){return e&&typeof e.id==='string'&&/^[a-z0-9-]+$/i.test(e.id)&&typeof e.name==='string'&&typeof e.fileId==='string';})) {
    data={schemaVersion:'case-index-3',ownerEmail:user.email,entries:[],complete:false};
  }
  if(data.scan&&!(typeof data.scan.id==='string'&&Array.isArray(data.scan.queue)&&Number.isInteger(data.scan.position)&&data.scan.position>=0&&data.scan.position<=data.scan.queue.length&&data.scan.queue.every(function(e){return e&&typeof e.fileId==='string'&&typeof e.folderName==='string'&&/^[a-z0-9-]+$/i.test(e.folderName);}))) {delete data.scan;data.complete=false;}
  return {file:file,data:data};
}
function writeCaseIndex_(folder,index,user) {
  var json=JSON.stringify(index.data);
  if(index.file)index.file.setContent(json);
  else index.file=folder.createFile(caseIndexName_(user),json,MimeType.PLAIN_TEXT);
}
function caseFileModifiedAt_(file,fallback) {
  return typeof file.getLastUpdated==='function'?file.getLastUpdated().getTime():Date.parse(fallback)||0;
}
function caseCatalogEntries_(data) {
  return data.entries.filter(function(e){return typeof e.id==='string'&&/^[a-z0-9-]+$/i.test(e.id)&&typeof e.name==='string';})
    .map(function(e){return {id:e.id,name:e.name,equipmentCount:e.equipmentCount,isSimulationReady:e.isSimulationReady,
      caseAppearance:e.caseAppearance??null,revision:e.revision,updatedAt:e.updatedAt,fileId:e.fileId,dataClassification:e.dataClassification,archived:e.archived===true};})
    .sort(function(a,b){return String(b.updatedAt).localeCompare(String(a.updatedAt));});
}
function getCaseCatalog_(user) {
  if(!getUserSettings_().workspaceRootFolderId)return {cases:[],refreshRequired:false,complete:true};
  var index=readCaseIndex_(getWorkspaceFolders_().index,user);
  // Bootstrap reads only the small catalog, never the complete case results.
  return {cases:caseCatalogEntries_(index.data),refreshRequired:true,complete:index.data.complete===true};
}

function refreshCaseCatalog_(user,cursor) {
  return withCaseWriteLock_(function(){
    if(!getUserSettings_().workspaceRootFolderId)return {cases:[],hasMore:false,cursor:null};
    var roots=getWorkspaceFolders_(),folder=roots.index,index=readCaseIndex_(folder,user),data=index.data;
    if(cursor&&(!data.scan||data.scan.id!==cursor))return {cases:caseCatalogEntries_(data),hasMore:!!data.scan,cursor:data.scan?.id||null};
    if(!cursor) {
      var queue=[],liveIds=new Set(),known=new Map(data.entries.map(e=>[e.fileId,e]));
      for(var location of ['cases','archived']){
        var parent=roots[location];
        if(!parent)continue;
        var children=parent.getFolders();
        while(children.hasNext()){
          var child=children.next(),id=child.getName();
          if(!/^[a-z0-9-]+$/i.test(id))continue;
          var manifest=findCaseManifest_(child,id);
          if(!manifest)continue;
          var fileId=manifest.getId(),modified=caseFileModifiedAt_(manifest),cached=known.get(fileId);
          liveIds.add(fileId);
          if(!cached||!Object.prototype.hasOwnProperty.call(cached,'caseAppearance')||cached.fileModifiedAt!==modified||cached.archived!==(location==='archived'))
            queue.push({fileId:fileId,folderName:id,location:location,modifiedAt:modified});
        }
      }
      data.entries=data.entries.filter(function(e){return liveIds.has(e.fileId);});
      queue.sort(function(a,b){return b.modifiedAt-a.modifiedAt;});
      data.scan={id:Utilities.getUuid(),queue:queue,position:0};
    }
    var scan=data.scan,started=Date.now(),reads=0;
    while(scan.position<scan.queue.length&&reads<ST_CASE_INDEX_LIMITS.maxReadsPerBatch&&(reads===0||Date.now()-started<ST_CASE_INDEX_LIMITS.maxBatchMs)) {
      var item=scan.queue[scan.position++];
      if(!['cases','archived'].includes(item.location))continue;
      var children=roots[item.location].getFoldersByName(item.folderName);
      if(!children.hasNext())continue;
      var current=findCaseManifest_(children.next(),item.folderName);
      // A moved/deleted file is not read through its stale ID.
      if(!current||current.getId()!==item.fileId)continue;
      var record=tryReadCaseFile_(current);reads++;
      data.entries=data.entries.filter(function(e){return e.fileId!==item.fileId;});
      if(record?.storageVersion==='case-folder-1'&&Array.isArray(record.simulationFiles)&&record.ownerEmail===user.email&&record.id===item.folderName&&typeof record.name==='string') {
        record.archived=item.location==='archived';
        data.entries=data.entries.filter(function(e){return e.id!==record.id;});
        data.entries.push(Object.assign(toCaseSummary_(record,current),{fileModifiedAt:caseFileModifiedAt_(current,record.updatedAt)}));
      }
    }
    var hasMore=scan.position<scan.queue.length;
    if(!hasMore){delete data.scan;data.complete=true;data.reconciledAt=new Date().toISOString();}
    writeCaseIndex_(folder,index,user);
    return {cases:caseCatalogEntries_(data),hasMore:hasMore,cursor:hasMore?scan.id:null};
  });
}

// Called under the same user lock as the case write. A catalog failure must not
// turn a successfully persisted case into an ambiguous failed-save response.
function updateCaseIndex_(caseData,file,user,removed) {
  try {
    var folder=getWorkspaceFolders_().index,index=readCaseIndex_(folder,user);
    index.data.entries=index.data.entries.filter(function(e){return e.id!==caseData.id&&e.fileId!==file.getId();});
    if(!removed)index.data.entries.push(Object.assign(toCaseSummary_(caseData,file),{fileModifiedAt:caseFileModifiedAt_(file,caseData.updatedAt)}));
    writeCaseIndex_(folder,index,user);
  }catch(error){console.error(JSON.stringify({event:'CASE_INDEX_UPDATE_FAILED',type:error?.name||'Error'}));}
}
