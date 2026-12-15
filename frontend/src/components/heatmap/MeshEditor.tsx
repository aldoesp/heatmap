import { ALL_RADIOS, buildCommonRadioMeshes } from '../../lib/commonRadioMesh';
import type { InterpolationMesh } from '../../lib/triangulation';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CircleMarker, Polygon, Tooltip } from 'react-leaflet';
import { buildRssiMeshes } from '../../lib/heatmapRssi';
import { correctedMesh, meshFingerprint, meshKey, type MeshCorrection, type TriangleIds } from '../../lib/meshCorrections';
import type { HeatmapRenderInput } from '../../lib/heatmapRender';
export function MeshEditor({ input, saved, onPreview, onSave, onClose }: {
  input: HeatmapRenderInput; saved: MeshCorrection[];
  onPreview: (value: MeshCorrection | null) => void;
  onSave: (value: MeshCorrection) => Promise<void>; onClose: () => void;
}) {
  const meshes = useMemo(() => (input.commonRadios ? buildCommonRadioMeshes(input.measurements,input.plan,input.polygons) : buildRssiMeshes(input.measurements,input.plan,{polygons:input.polygons})).meshes, [input.commonRadios,input.measurements,input.plan,input.polygons]);
  const [key,setKey] = useState('');
  const [mesh, setMesh] = useState<InterpolationMesh>();
  const [baseFingerprint, setBaseFingerprint] = useState('');
  const [baseVersion, setBaseVersion] = useState(0);
  const stored = saved.find(c => c.key === key);
  const [history,setHistory] = useState<(TriangleIds[] | null)[]>([]);
  const [index,setIndex] = useState(0);
  const [selected,setSelected] = useState<number[]>([]);
  const [vertices,setVertices] = useState<string[]>([]);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [compare,setCompare] = useState(false);
  const dirty = history.length > 0 && index > 0;
  const automatic = mesh?.triangles.map(t => [t.a.sourceId,t.b.sourceId,t.c.sourceId] as TriangleIds) ?? [];
  const draft = history[index] ?? null;
  const triangles = draft ?? automatic;
  const fingerprint = baseFingerprint;
  const correction = {key,fingerprint,triangles:draft,version:baseVersion};
  const stale = !!stored?.triangles && stored.fingerprint !== fingerprint;
  useEffect(() => {
    onPreview(key && history.length ? {key,fingerprint,triangles:compare ? null : history[index],version:baseVersion} : null);
  }, [key,fingerprint,history,index,compare,baseVersion,onPreview]);
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => { if (dirty) {e.preventDefault(); e.returnValue='';} };
    window.addEventListener('beforeunload',unload);
    return () => window.removeEventListener('beforeunload',unload);
  },[dirty]);
  function choose(next: string) {
    if (dirty && !window.confirm('Abandonner les modifications non enregistrées ?')) return;
    const m = meshes.find(m => meshKey(m) === next);
    const c = saved.find(c => c.key === next);
    setMesh(m);setBaseFingerprint(m ? meshFingerprint(m,input.polygons) : '');setBaseVersion(c?.version ?? 0);
    setKey(next); setIndex(0); setHistory([m && c?.fingerprint === meshFingerprint(m,input.polygons) ? c.triangles : null]);
    setSelected([]);setVertices([]);setError('');setCompare(false);
  }
  function change(next: TriangleIds[] | null) {
    if (!mesh) return;
    try {
      if (next) correctedMesh(mesh,next,input.polygons);
      setHistory([...history.slice(0,index+1),next]);setIndex(index+1);setSelected([]);setVertices([]);setError('');setCompare(false);
    } catch(e) {setError((e as Error).message);}
  }
  function flip() {
    if(selected.length !== 2) return;
    const a=triangles[selected[0]], b=triangles[selected[1]];
    const shared=a.filter(id=>b.includes(id)), aa=a.find(id=>!b.includes(id)), bb=b.find(id=>!a.includes(id));
    if(shared.length!==2 || !aa || !bb) return setError('Sélectionne deux triangles adjacents.');
    const point=(id:string)=>mesh!.points.find(p=>p.sourceId===id)!;
    const side=(u:string,v:string,w:string)=>{const p=point(u),q=point(v),r=point(w);return(q.xPx-p.xPx)*(r.yPx-p.yPx)-(q.yPx-p.yPx)*(r.xPx-p.xPx);};
    if(side(aa,bb,shared[0])*side(aa,bb,shared[1])>=0) return setError('Le quadrilatère doit être convexe.');
    change([...triangles.filter((_,i)=>!selected.includes(i)),[aa,bb,shared[0]],[aa,bb,shared[1]]]);
  }
  const target=document.getElementById('heatmap-map-tools');
  const button='min-h-9 rounded border border-glass-border-soft px-2 text-xs disabled:opacity-40';
  return <>
    {target && createPortal(<div className="space-y-2 text-sm" aria-label="Éditeur des triangles">
      <strong>Modifier les triangles</strong>
      <select aria-label="Maillage à modifier" className="w-full bg-bg" value={key} disabled={busy} onChange={e=>choose(e.target.value)}>
        <option value="">Choisir une radio et une zone</option>
        {meshes.map(m=><option key={meshKey(m)} value={meshKey(m)}>{m.scope.bssid === ALL_RADIOS ? 'Toutes les radios — meilleur signal par point' : `${m.scope.bssid} · ${m.scope.frequency_mhz} MHz`} · {m.polygonId ?? 'sans zone'} · {m.scope.surveyId}</option>)}
      </select>
      {stale && <p>Correction obsolète : le maillage automatique est utilisé.</p>}
      {mesh && <fieldset disabled={busy || compare} className="flex flex-wrap gap-2">
        <p className="w-full text-xs">Clique sur trois mesures pour ajouter un triangle. Pour ajuster : sélectionne un triangle puis trois sommets de remplacement. Deux triangles sélectionnés permettent d’inverser leur diagonale.</p>
        <button className={button} disabled={vertices.length!==3} onClick={()=>change([...triangles,vertices as TriangleIds])}>Ajouter ({vertices.length}/3)</button>
        <button className={button} disabled={vertices.length!==3 || selected.length!==1} onClick={()=>change(triangles.map((t,i)=>i===selected[0]?vertices as TriangleIds:t))}>Remplacer les sommets</button>
        <button className={button} disabled={!selected.length} onClick={()=>change(triangles.filter((_,i)=>!selected.includes(i)))}>Supprimer</button>
        <button className={button} disabled={selected.length!==2} onClick={flip}>Inverser la diagonale</button>
        <button className={button} onClick={()=>{setVertices([]);setSelected([]);}}>Effacer la sélection</button>
        <button className={button} disabled={index===0} onClick={()=>{setIndex(index-1);setSelected([]);}}>Annuler</button>
        <button className={button} disabled={index>=history.length-1} onClick={()=>{setIndex(index+1);setSelected([]);}}>Rétablir</button>
        <button className={button} onClick={()=>change(null)}>Rétablir le maillage automatique</button>
      </fieldset>}
      <button className={button} disabled={!mesh || busy} onClick={()=>setCompare(!compare)}>{compare?'Revenir au brouillon':'Comparer à l’automatique'}</button>
      <button className={button} disabled={!dirty || busy} onClick={async()=>{setBusy(true);try{await onSave(correction);onPreview(null);onClose();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Enregistrer</button>
      <button className={button} disabled={busy} onClick={()=>{if(!dirty || window.confirm('Abandonner les modifications ?')){onPreview(null);onClose();}}}>Abandonner / fermer</button>
      {error && <p role="alert">{error}</p>}
    </div>,target)}
    {!compare && mesh && triangles.map((ids,i)=><Polygon key={i} positions={ids.map(id=>{const p=mesh.points.find(p=>p.sourceId===id)!;return [p.yPx,p.xPx];})} pathOptions={{color:selected.includes(i)?'#ffcc00':'#152535',weight:2,fillOpacity:.06}} eventHandlers={{click:()=>setSelected(previous=>previous.includes(i)?previous.filter(n=>n!==i):[...previous.slice(-1),i])}} />)}
    {!compare && mesh?.points.map(p=><CircleMarker key={p.sourceId} center={[p.yPx,p.xPx]} radius={7} pathOptions={{color:vertices.includes(p.sourceId)?'#ffcc00':'white',fillColor:'#17212b',fillOpacity:1}} eventHandlers={{click:()=>setVertices(previous=>previous.includes(p.sourceId)?previous.filter(id=>id!==p.sourceId):[...previous.slice(-2),p.sourceId])}}><Tooltip>{p.rssi} dBm</Tooltip></CircleMarker>)}
  </>;
}
