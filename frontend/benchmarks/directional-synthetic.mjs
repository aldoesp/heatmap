// Validation numérique des champs et de leur représentation dans le raster.
import { buildRssiMeshes } from '../tests-build/src/lib/heatmapRssi.js';
import { createHeatmapRender, prepareHeatmapProbe } from '../tests-build/src/lib/heatmapRender.js';
import { createDirectionalField } from '../tests-build/src/lib/directionalRssi.js';
import { buildCoverageField,buildDirectionalCoverageField } from '../tests-build/src/lib/coverageField.js';
import { buildRegularizedRssiField } from '../tests-build/src/lib/regularizedRssi.js';
import { buildColourLut, DEFAULT_HEATMAP_COLOURS,lutColourForRssi } from '../tests-build/src/lib/heatmapColours.js';
import { buildZoneMask, pointInPolygonPx } from '../tests-build/src/lib/polygon.js';
const plan={id:'synth',width:64,height:64};
const methods=['hybrid','regularized','directional'];
const makeZone=vertices=>[{id:'z',vertices:vertices.map(([x,y])=>({x:x/64,y:y/64}))}];
const square=makeZone([[0,0],[64,0],[64,64],[0,64]]);
const notch=makeZone([[0,0],[64,0],[64,64],[40,64],[40,16],[24,16],[24,64],[0,64]]);
const grid=[8,20,32,44,56].flatMap(x=>[8,20,32,44,56].map(y=>[x,y]));
const irregular=[[4,4],[8,24],[4,48],[24,12],[28,32],[20,52],[40,4],[48,20],[56,36],[40,56],[60,60]];
const affine=(x,y)=>-40-x/4-y/4;
const pieces=(x,y)=>affine(x,y)+Math.max(0,x-32)/2;
const fluct=[-3,2,5,-6,4,0,-2];
const data=[
  ['constant',grid,()=>-65,square],['affine',grid,affine,square],['piecewise',grid,pieces,square],
  ['irregular',irregular,affine,square],['sparse',[[4,4],[8,4],[4,8],[56,52],[60,52]],affine,square],
  ['concave',grid.filter(([x,y])=>x<24||x>40||y<16),affine,notch],
  ['fluctuation',grid,affine,square],['multipleBorders',irregular,pieces,square]
];
const output=[];
for(const [name,coords,truth,polygons] of data){
  const measurements=coords.map(([x,y],i)=>({plan_id:plan.id,survey_id:'S',scan_point_id:'p'+i,
    bssid:'02:00:00:00:00:01',band:'5GHz',frequency_mhz:5180,ssid:'synthetic',bssid_name:'test',
    x:x/64,y:y/64,rssi:truth(x,y)+(name==='fluctuation'?fluct[i%fluct.length]:0),quality:50}));
  const input={plan,measurements,polygons,points:[],apPositions:[],accessPoints:[],metric:'rssi',radius:0,bands:[],
    lut:buildColourLut(DEFAULT_HEATMAP_COLOURS),showEstimated:true};
  const mesh=rs=>buildRssiMeshes(rs,plan,{polygons}).meshes;
  const meshes=mesh(measurements), reversed=mesh([...measurements].reverse());
  const mask=buildZoneMask(polygons[0].vertices,64,64);
  for(const calculation of methods){
    const make=(ms,rs)=>calculation==='directional'?buildDirectionalCoverageField(ms,polygons):
      calculation==='hybrid'?buildCoverageField(ms,polygons,[],[]):buildRegularizedRssiField(rs,plan,polygons,ms);
    const field=make(meshes,measurements), again=make(reversed,[...measurements].reverse());
    const settings={...input,calculation};
    const render=createHeatmapRender(settings),probe=prepareHeatmapProbe(settings);
    const check={name,calculation,measurements:measurements.length,triangles:meshes[0]?.triangles.length??0,
      missingAnchor:0,maskLeaks:0,pixelMismatch:0,probeMismatch:0,nonFinite:0,
      permutedStatus:0,permutedMaxDb:0,edgeCount:0,maxSharedEdgeJumpDb:0,
      interior:{n:0,maxTruthError:0},exterior:{n:0,maxTruthError:0},edgesChosen:0,borderIdMismatch:0};
    for(const r of measurements){
      const s=probe(r.x*64,r.y*64);
      if(s.status!=='MEASURED'||s.rssi!==r.rssi) check.missingAnchor++;
    }
    const directional=calculation==='directional'&&meshes.length?createDirectionalField(meshes[0],{zone:polygons[0]}):null;
    const directionalReverse=directional?createDirectionalField(reversed[0],{zone:polygons[0]}):null;
    const borders=new Set();
    for(let iy=0;iy<64;iy++) for(let ix=0;ix<64;ix++){
      const x=ix/63*64,y=(1-iy/63)*64;
      const s=field.sample(x,y), other=again.sample(x,y);
      if(s.status!==other.status) check.permutedStatus++;
      if(s.rssi!==null && other.rssi!==null) check.permutedMaxDb=Math.max(check.permutedMaxDb,Math.abs(s.rssi-other.rssi));
      if(s.rssi!==null){
        if(!Number.isFinite(s.rssi)) check.nonFinite++;
        if(!pointInPolygonPx(x,y,mask.pixels)) check.maskLeaks++;
        const part=s.status==='EXTRAPOLATED'?check.exterior:check.interior;
        part.n++;part.maxTruthError=Math.max(part.maxTruthError,Math.abs(s.rssi-truth(x,y)));
      }
      if(directional && s.status==='EXTRAPOLATED'){
        const first=directional.sample(x,y),second=directionalReverse.sample(x,y);
        borders.add(first.triangleId);
        if(first.triangleId!==second.triangleId) check.borderIdMismatch++;
      }
      const actual=render.sample(x,y), independent=probe(x,y);
      if(actual.status!==independent.status || actual.rssi!==independent.rssi)check.probeMismatch++;
      let color=[0,0,0,0];
      if(actual.status!=='NO_DATA'){
        color=lutColourForRssi(settings.lut,actual.rssi);
        if(actual.status==='EXTRAPOLATED'){
          if(calculation==='hybrid')color[3]=Math.round(color[3]*(.4+.6*actual.confidence));
          else if((ix+iy)%10===0)for(let c=0;c<3;c++)color[c]=Math.round(color[c]*.75+255*.25);
        }
      }
      if(color.some((v,c)=>render.image.data[(iy*64+ix)*4+c]!==v))check.pixelMismatch++;
    }
    check.edgesChosen=borders.size;
    const edges=new Map();
    for(const tri of meshes[0]?.triangles??[]){
      if(!tri.supported)continue;
      for(const [a,b] of [[tri.a,tri.b],[tri.b,tri.c],[tri.c,tri.a]]){
        const key=[a.sourceId,b.sourceId].sort().join('/');
        if(edges.has(key)){
          const x=(a.xPx+b.xPx)/2,y=(a.yPx+b.yPx)/2;
          const len=Math.hypot(a.xPx-b.xPx,a.yPx-b.yPx);
          const dx=(a.yPx-b.yPx)/len*1e-6,dy=(b.xPx-a.xPx)/len*1e-6;
          const left=field.sample(x-dx,y-dy).rssi,right=field.sample(x+dx,y+dy).rssi;
          if(left===null||right===null) throw Error('Arête partagée sans donnée');
          check.edgeCount++;check.maxSharedEdgeJumpDb=Math.max(check.maxSharedEdgeJumpDb,Math.abs(left-right));
        }
        edges.set(key,true);
      }
    }
    output.push(check);
  }
}
console.log(JSON.stringify(output));
