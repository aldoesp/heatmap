import { useCallback, useEffect, useRef, useState } from 'react';
import { workspaceFetch } from '../lib/accountScope';
import { API_BASE } from '../lib/apiRead';
import type { MeshCorrection } from '../lib/meshCorrections';
const EMPTY: MeshCorrection[] = [];
export function useMeshCorrections(planId: string | undefined) {
  const [state,setState]=useState<{planId:string;items:MeshCorrection[]}|null>(null);
  const [error,setError]=useState('');
  const generation=useRef(0);
  const reload=useCallback(async()=>{
    const request=++generation.current;
    if(!planId)return;
    const res=await workspaceFetch(`${API_BASE}/api/v1/mesh-corrections/${encodeURIComponent(planId)}`);
    if(!res.ok)throw new Error('Impossible de charger les corrections du maillage.');
    const items: MeshCorrection[]=await res.json();
    if(request===generation.current){setState({planId,items});setError('');}
  },[planId]);
  useEffect(()=>{void reload().catch(e=>setError(e.message));},[reload]);
  useEffect(() => {
    const refresh = () => { void reload().catch(e => setError(e.message)); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [reload]);
  const save=async(value:MeshCorrection)=>{
    if(!planId)throw new Error('Plan indisponible.');
    const res=await workspaceFetch(`${API_BASE}/api/v1/mesh-corrections/${encodeURIComponent(planId)}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
    if(!res.ok){const body=await res.json().catch(()=>({}));throw new Error(body.error ?? 'Enregistrement impossible.');}
    await reload();
  };
  return {items:state && state.planId===planId?state.items:EMPTY,loading:!!planId && state?.planId!==planId,error,reload,save};
}
