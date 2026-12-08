// Depuis la racine, après npm test dans frontend :
// node frontend/benchmarks/directional-validation.mjs > /tmp/directional-science.json
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { buildRssiMeshes } from '../tests-build/src/lib/heatmapRssi.js';
import { buildCoverageField, buildDirectionalCoverageField } from '../tests-build/src/lib/coverageField.js';
import { buildRegularizedRssiField } from '../tests-build/src/lib/regularizedRssi.js';
import { buildZoneMask, pointInPolygonPx } from '../tests-build/src/lib/polygon.js';

import { createDirectionalField } from '../tests-build/src/lib/directionalRssi.js';
import { barycentricWeightsUnclamped,prepareBarycentricTriangle } from '../tests-build/src/lib/triangulation.js';

const outsideRange = [];
const Database = createRequire(new URL('../../backend/package.json', import.meta.url))('better-sqlite3');
const db = new Database(process.env.DB_PATH ?? fileURLToPath(new URL('../../backend/data/heatmap.db', import.meta.url)),
  { readonly: true, fileMustExist: true });
db.exec('PRAGMA query_only=ON; BEGIN');
const inventory = db.prepare('SELECT mode, count(*) scans FROM scans GROUP BY mode').all();
const campaigns = db.prepare(`
  SELECT p.id, p.name, p.width, p.height, s.id survey, s.name campaign
  FROM surveys s JOIN plans p ON p.id=s.plan_id
  ORDER BY (p.name LIKE '%(copie)%'), (p.name LIKE 'Import CSV%'), (s.name LIKE 'Import CSV%'),p.name,s.id`).all();
const query = db.prepare(`
  SELECT p.id scan_point_id,p.x,p.y,p.plan_id,p.survey_id,lower(o.bssid) bssid,
         o.rssi,o.band,o.frequency_mhz,o.timestamp_us
  FROM scan_points p JOIN scans s ON s.scan_point_id=p.id JOIN observations o ON o.scan_id=s.id
  WHERE p.survey_id=? AND p.is_enabled=1 AND s.mode='live'
    AND o.band IN ('2.4GHz','5GHz') AND o.rssi BETWEEN -127 AND 0
    AND p.x BETWEEN 0 AND 1 AND p.y BETWEEN 0 AND 1
    AND NOT EXISTS (SELECT 1 FROM bssid_rules b WHERE lower(b.bssid)=lower(o.bssid) AND b.blacklisted)
  ORDER BY p.x,p.y,bssid,o.band,o.frequency_mhz,o.rssi DESC,p.id,o.id`);
const modes = ['hybrid','regularized','directional'];
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pos = p => JSON.stringify([p.x,p.y]);
const groups = [], cases = [], audit = [], seen = new Map();
const divide = (values, key) => {
  const result = new Map();
  for (const value of values) {
    const k = key(value);
    if (!result.has(k)) result.set(k, []);
    result.get(k).push(value);
  }
  return result;
};
for (const plan of campaigns) {
  const raw = query.all(plan.survey);
  const unique = [...divide(raw,r => JSON.stringify([r.x,r.y,r.bssid,r.band,r.frequency_mhz])).values()]
    .map(rows => ({ ...rows[0], stamps: [...new Set(rows.map(r=>r.timestamp_us).filter(t=>t>0))] }));
  const fingerprint = hash(unique.map(r=>[r.x,r.y,r.bssid,r.band,r.frequency_mhz,r.rssi]));
  const info = { plan:plan.name, campaign:plan.campaign, survey:plan.survey, raw:raw.length, distinct:unique.length, fingerprint };
  audit.push(info);
  if (!unique.length) continue;
  if (seen.has(fingerprint)) { info.copyOf = seen.get(fingerprint); continue; }
  seen.set(fingerprint,plan.survey);
  const polygons = db.prepare('SELECT id, vertices FROM polygons WHERE plan_id=? ORDER BY id').all(plan.id)
    .map(p => ({ id:p.id, vertices:JSON.parse(p.vertices) }));
  const ap = db.prepare('SELECT bssid,x,y FROM ap_positions WHERE plan_id=?').all(plan.id);
  const aps = db.prepare('SELECT id,x,y,bssids FROM access_points WHERE plan_id=?').all(plan.id)
    .map(p=>({...p,bssids:JSON.parse(p.bssids)}));
  const zones = polygons.length ? polygons : [null];
  const used = new Set();
  info.zoneCounts = [];
  for (const zone of zones) {
    const mask = zone && buildZoneMask(zone.vertices,plan.width,plan.height);
    const rows = unique.filter(r=>!zone || (mask && pointInPolygonPx(r.x*plan.width,r.y*plan.height,mask.pixels)));
    const coords = [...divide(rows,pos).values()].map(rs=>rs[0]);
    info.zoneCounts.push({zone:zone?.id ?? null,positions:coords.length,rows:rows.length});
    if (!rows.length) continue;
    const xs = coords.map(p=>p.x), ys = coords.map(p=>p.y);
    const axis = (Math.max(...xs)-Math.min(...xs))*plan.width >= (Math.max(...ys)-Math.min(...ys))*plan.height ? 'x':'y';
    const ordered = coords.map(r=>r[axis]).sort((a,b)=>a-b);
    // Choose a half-plane split with at least two distinct sites on both sides.
    let cut = null, imbalance = Infinity;
    for (let i=2;i<=ordered.length-2;i++) {
      if (ordered[i]===ordered[i-1] || Math.abs(ordered.length-2*i)>=imbalance) continue;
      cut=(ordered[i]+ordered[i-1])/2;
      imbalance=Math.abs(ordered.length-2*i);
    }
    for (const strata of divide(rows,r=>JSON.stringify([r.bssid,r.frequency_mhz,r.band])).values()) {
      const group = groups.length;
      groups.push({survey:plan.survey,zone:zone?.id ?? null, radio:hash(strata[0].bssid).slice(0,16),
        band:strata[0].band,frequency:strata[0].frequency_mhz,axis,cut,sites:strata.length});
      const polygons = zone ? [zone] : [];
      for (const protocol of ['A','B']) {
        if (protocol==='B' && coords.length<2) continue;
        const fold = protocol==='A' ? pos : r=> cut===null ? 0 : Number(r[axis]>=cut);
        for (const [key,held] of divide(strata,fold)) {
          const targets=held.filter(r=>!used.has(r));
          if (!targets.length) continue;
          const purge=new Set(held.flatMap(r=>r.stamps));
          const training=strata.filter(r=>fold(r)!==key && !r.stamps.some(t=>purge.has(t)));
          const {meshes}=buildRssiMeshes(training,plan,{polygons});
          const fields=[buildCoverageField(meshes,polygons,ap,aps),
            buildRegularizedRssiField(training,plan,polygons,meshes),buildDirectionalCoverageField(meshes,polygons)];
          for (const r of targets) {
            assert(!training.some(t=>pos(t)===pos(r)));
            const predictions=fields.map(f=>{
              const s=f.sample(r.x*plan.width,r.y*plan.height);
              if (s.status==='NO_DATA') return null;
              assert(Number.isFinite(s.rssi) && ['INTERPOLATED','EXTRAPOLATED'].includes(s.status));
              return [s.status==='INTERPOLATED'?'I':'E',s.rssi];
            });
            const d=predictions[2];
            if(d && (d[1]>0 || d[1]<-127)){
              const x=r.x*plan.width,y=r.y*plan.height;
              const field=createDirectionalField(meshes[0],{zone:zone??undefined});
              const id=field.sample(x,y).triangleId;
              const tri=meshes[0].triangles.find(t=>t.id===id);
              const vertices=[tri.a,tri.b,tri.c].map(p=>[p.xPx,p.yPx,p.rssi]);
              const weights=barycentricWeightsUnclamped(x,y,prepareBarycentricTriangle(tri));
              const k=weights.findIndex(w=>w<0),t=1-weights[k],a=vertices[k];
              const ap=Math.hypot(x-a[0],y-a[1]);
              outsideRange.push({protocol,group,truth:r.rssi,prediction:d[1],query:[x,y],triangle:id,
                vertices,weights,t,aiPx:ap/t,ipPx:ap*(1-1/t),limitPx:field.maxDistancePx});
            }
            cases.push([protocol,group,r.x,r.y,r.rssi,training.length,strata.length-held.length-training.length,...predictions]);
          }
        }
      }
    }
    rows.forEach(r=>used.add(r));
  }
  info.outside=unique.length-used.size;
}
db.exec('ROLLBACK');db.close();
function metrics(errors) {
  const n=errors.length;
  if(!n) return {n};
  const abs=errors.map(Math.abs).sort((a,b)=>a-b);
  const mean=xs=>xs.reduce((a,b)=>a+b,0)/n;
  return {n,mae:mean(abs),rmse:Math.sqrt(mean(errors.map(x=>x*x))),bias:mean(errors),max:abs.at(-1),p90:abs[Math.ceil(n*.9)-1]};
}
const summary=[];
for(const protocol of ['A','B']) for(const band of ['2.4GHz','5GHz']) {
  const tested=cases.filter(r=>r[0]===protocol && groups[r[1]].band===band);
  const common=tested.filter(r=>r.slice(7).every(Boolean));
  for(const [index,method] of modes.entries()) {
    const col=7+index;
    const score=rs=>metrics(rs.map(r=>r[col][1]-r[4]));
    const partition=rs=>({all:score(rs),I:score(rs.filter(r=>r[col][0]==='I')),E:score(rs.filter(r=>r[col][0]==='E'))});
    const available=tested.filter(r=>r[col]);
    summary.push({protocol,band,method,targets:tested.length,noData:tested.length-available.length,
      coverage:available.length/tested.length,available:partition(available),common:partition(common)});
  }
}
console.log(JSON.stringify({outsideRange,inventory,audit,groups,caseColumns:['protocol','group','x','y','truth','trainingSites','purgedSites',...modes],
  predictionFormat:'null = NO_DATA, sinon [I ou E, dBm]',summary,cases}));
