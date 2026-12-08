// Depuis frontend, compiler d'abord tsconfig.bench.json et tsconfig.test.json.
// node --expose-gc benchmarks/directional-timings.mjs hybrid (ou regularized/directional)
import { createHash } from 'node:crypto';
import { input } from '../bench-build/benchmarks/phase2-fixture.js';
import { buildRssiMeshes } from '../tests-build/src/lib/heatmapRssi.js';
import { buildCoverageField, buildDirectionalCoverageField } from '../tests-build/src/lib/coverageField.js';
import { buildRegularizedRssiField } from '../tests-build/src/lib/regularizedRssi.js';
import { indexMeasuredRssi } from '../tests-build/src/lib/measuredRssi.js';
import { rasterizeRegularizedRssi } from '../tests-build/src/lib/regularizedRaster.js';
import { rasterizeRssiHybrid } from '../tests-build/src/lib/heatmapRaster.js';
import { buildZoneMask, pointInPolygonPx } from '../tests-build/src/lib/polygon.js';
import { createHeatmapRender } from '../tests-build/src/lib/heatmapRender.js';
const calculation=process.argv[2];
if(!['hybrid','regularized','directional'].includes(calculation)) throw Error('Méthode inconnue');
const radios=[...new Set(input.measurements.map(r=>r.bssid))].slice(0,2);
const rows=input.measurements.filter(r=>radios.includes(r.bssid));
const plan={...input.plan,width:480,height:320};
const {polygons,lut}=input;
const timed=fn=>{
  const start=performance.now(),value=fn();
  return [value,performance.now()-start];
};
const digest=image=>createHash('sha256').update(image.data).digest('hex');
function once(){
  global.gc();
  const before=process.memoryUsage();
  const [meshes,meshMs]=timed(()=>buildRssiMeshes(rows,plan,{polygons}).meshes);
  const [prepared,fieldMs]=timed(()=>{
    const field=calculation==='hybrid'?buildCoverageField(meshes,polygons,input.apPositions,input.accessPoints):
      calculation==='regularized'?buildRegularizedRssiField(rows,plan,polygons,meshes):buildDirectionalCoverageField(meshes,polygons);
    const measured=indexMeasuredRssi(rows,plan,polygons,plan);
    const mask=buildZoneMask(polygons[0].vertices,plan.width,plan.height);
    return {sample:(x,y)=>measured.sampleAt(x,y)??field.sample(x,y),mask};
  });
  const [img,rasterMs]=timed(()=>calculation==='hybrid'?
    rasterizeRssiHybrid(prepared,(x,y)=>pointInPolygonPx(x,y,prepared.mask.pixels),480,320,480,320,lut):
    rasterizeRegularizedRssi(prepared,480,320,480,320,lut,true,calculation==='regularized'));
  const after=process.memoryUsage();
  return {calculation,meshMs,fieldMs,rasterMs,before,after,maxRSSKiB:process.resourceUsage().maxRSS,sha256:digest(img)};
}
const warmup=once(),results=Array.from({length:5},once);
const integrated=digest(createHeatmapRender({...input,plan,measurements:rows,calculation}).image);
if(results.some(r=>r.sha256!==integrated))throw Error('Raster décomposé divergent');
console.log(JSON.stringify({warmup,results}));
