import { test, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH=':memory:';
const { getDb, closeDb }=await import('../src/database/db.js');
const { default: router }=await import('../src/routes/meshCorrections.routes.js');
const { heatmapBySurvey }=await import('../src/repositories/scans.repository.js');
const { buildRssiMeshes }=await import('../../frontend/engine-build/lib/heatmapRssi.js');
const { meshKey,meshFingerprint }=await import('../../frontend/engine-build/lib/meshCorrections.js');
const { getDataRevision }=await import('../src/cache/dataRevision.js');
const db=getDb();
after(closeDb);
db.prepare("INSERT INTO plans(id,name,file_name,stored_file,image_url,mime,width,height,size_bytes) VALUES('p','p','p','p','p','image/png',100,100,1)").run();
db.prepare("INSERT INTO surveys(id,plan_id,name) VALUES('s','p','s')").run();
for(const [id,x,y] of [['a',.1,.1],['b',.9,.1],['c',.1,.9]]){
 db.prepare("INSERT INTO scan_points(id,plan_id,survey_id,x,y) VALUES(?,'p','s',?,?)").run(id,x,y);
 db.prepare("INSERT INTO scans(id,scan_point_id,plan_id,mode,scanned_at) VALUES(?,?,'p','test','2026-01-01')").run(id,id);
 db.prepare("INSERT INTO observations(scan_id,bssid,band,frequency_mhz,rssi,quality,level,security,standard) VALUES(?,'aa:bb:cc:dd:ee:ff','5GHz',5180,-50,80,'good','open','ac')").run(id);
}
const mesh=buildRssiMeshes(heatmapBySurvey('s'),{id:'p',width:100,height:100}).meshes[0];
const body={key:meshKey(mesh),fingerprint:meshFingerprint(mesh,[]),triangles:[],version:0};
function call(method,body,planId='p'){
 const route=router.stack.find(layer=>layer.route?.methods[method]).route.stack[0].handle;
 const response={statusCode:200,status(n){this.statusCode=n;return this;},json(value){this.value=value;return this;},sendStatus(n){this.statusCode=n;return this;}};
 route({params:{planId},body},response,error=>{throw error;});return response;
}
test('save, reload, conflict, restore and invalid references',()=>{
 const revision=getDataRevision().revision;
 const saved=call('put',body);assert.equal(saved.statusCode,200);assert.equal(saved.value.version,1);
 assert.ok(getDataRevision().revision>revision);
 assert.deepEqual(call('get').value,[saved.value]);
 const beforeConflict=getDataRevision().revision;
 assert.equal(call('put',body).statusCode,409);assert.equal(getDataRevision().revision,beforeConflict);
 assert.equal(call('put',{...body,version:1,triangles:[['a','b','foreign']]}).statusCode,400);
 assert.equal(call('put',{...body,version:1,fingerprint:'old'}).statusCode,409);
 assert.equal(call('put',body,'other-plan').statusCode,400);
 assert.equal(call('put',{...body,version:1,triangles:null}).value.version,2);
 assert.equal(call('get').value[0].triangles,null);
});

test('saves and reloads the common all-radio scope separately', async()=>{
 const {buildCommonRadioMeshes,ALL_RADIOS}=await import('../../frontend/engine-build/lib/commonRadioMesh.js');
 const common=buildCommonRadioMeshes(heatmapBySurvey('s'),{id:'p',width:100,height:100},[]).meshes[0];
 assert.equal(common.scope.bssid,ALL_RADIOS);
 const correction={key:meshKey(common),fingerprint:meshFingerprint(common,[]),triangles:[['a','b','c']],version:0};
 const saved=call('put',correction);
 assert.equal(saved.statusCode,200);assert.equal(saved.value.version,1);
 assert.equal(call('get').value.length,2);
 assert.equal(call('put',correction).statusCode,409);
});
