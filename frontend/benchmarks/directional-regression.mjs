// Référence indépendante si disponible : passer son heatmapRender.js en argument.
// Sinon reconstruire les chemins Hybride/Régularisé à partir de l'état local
// antérieur à l'intégration et des deux noyaux archivés au commit b7ba664.
import { input } from '../bench-build/benchmarks/phase2-fixture.js';
import { createHeatmapRender as current } from '../tests-build/src/lib/heatmapRender.js';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, cp, writeFile, readFile, symlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';

async function reconstruct() {
  const frontend=fileURLToPath(new URL('../',import.meta.url));
  const temp=await mkdtemp(join(tmpdir(),'directional-reference-'));
  await cp(join(frontend,'tests-build/src'),join(temp,'src'),{recursive:true});
  await symlink(join(frontend,'node_modules'),join(temp,'node_modules'));
  await writeFile(join(temp,'package.json'),'{"type":"module"}');
  for(const lib of ['triangulation','regularizedRaster']) {
    const src=execFileSync('git',['show','b7ba664:frontend/src/lib/'+lib+'.ts'],{cwd:frontend,encoding:'utf8'});
    const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2023}});
    await writeFile(join(temp,'src/lib',lib+'.js'),js.outputText);
  }
  const path=join(temp,'src/lib/heatmapRender.js');
  const original=await readFile(path,'utf8');
  const restored=original.replace(/input.calculation === 'directional'\s*\? buildDirectionalCoverageField[^\n]*\n\s*: input.calculation !== 'hybrid'/,"input.calculation !== 'hybrid'")
    .replace(", input.calculation !== 'directional');",");")
    .replace("sample: (x, y) => ({ ...field.sample(x, y) }), durationMs","sample: field.sample, durationMs");
  if(restored.includes("input.calculation === 'directional'") || restored===original) throw Error('Vérifier le routage de référence.');
  await writeFile(path,restored);
  return path;
}
const referencePath=process.argv.slice(2).find(arg=>arg!=='--timings') ?? await reconstruct();
const {createHeatmapRender:reference}=await import(pathToFileURL(referencePath).href);
const hash=data=>createHash('sha256').update(data).digest('hex');
if (process.argv.includes('--timings')) {
  // Alterner les méthodes et l'ordre des versions, puis omettre le tour zéro.
  const runs=[];
  for (let i=0;i<=20;i++) {
    for (const method of i%2 ? ['regularized','hybrid'] : ['hybrid','regularized']) {
      const order=(Math.floor(i/2)+Number(method==='hybrid'))%2
        ? ['current','reference'] : ['reference','current'];
      for (const v of order) {
        const r=(v==='reference'?reference:current)({...input,calculation:method});
        runs.push({i,method,v,ms:r.durationMs});
      }
    }
  }
  const big=current({...input,calculation:'directional',maxRasterDimension:2048});
  console.log(JSON.stringify({runs,directional2048:{ms:big.durationMs,
    dimensions:[big.image.width,big.image.height],rgba:hash(big.image.data)}}));
  process.exit(0);
}
const output=[];
for(const calculation of ['hybrid','regularized']){
  for(const [label,options] of [['display',{}],['export2048',{maxRasterDimension:2048}],
    ['band24',{measurements:input.measurements.filter(r=>r.band==='2.4GHz')}],
    ['oneRadio',{measurements:input.measurements.filter(r=>r.bssid===input.measurements[0].bssid)}],
    ['hidden',{showEstimated:false}],['noZone',{polygons:[]}],['empty',{measurements:[]}]]){
    const data={...input,...options,calculation};
    const pair=[reference,current].map(fn=>{
      const r=fn(data);
      const probes=[];
      for(let i=0;i<31;i++)for(let j=0;j<23;j++) probes.push(r.sample(i/30*data.plan.width,j/22*data.plan.height));
      return {ms:r.durationMs,rgba:hash(r.image.data),contours:hash(JSON.stringify(r.image.contours)),
        metadata:hash(JSON.stringify(r.metadata)),probes:hash(JSON.stringify(probes)),covered:r.image.coveredPixels};
    });
    output.push({calculation,label,reference:pair[0],current:pair[1]});
  }
}
console.log(JSON.stringify(output));
