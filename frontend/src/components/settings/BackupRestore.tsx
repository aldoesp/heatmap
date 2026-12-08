import { preferenceKey } from '../../lib/accountScope';
import { useRef, useState } from 'react';
import { restoreFullBackup } from '../../lib/api';

export function BackupRestore() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function restore() {
    if (!file || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const { preferences } = await restoreFullBackup(file);
      setFile(null);
      try {
        for (const key of ['heatmap:activePlanId', 'heatmap:theme', 'heatmap:radiusPx', 'upload:plan']) {
          if (typeof preferences[key] === 'string') localStorage.setItem(preferenceKey(key), preferences[key]);
          else localStorage.removeItem(preferenceKey(key));
        }
      } catch {
        setMessage('Données restaurées. Le navigateur a bloqué la restauration des préférences locales.');
        return;
      }
      location.hash = '#/surveys';
      location.reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Impossible de restaurer la sauvegarde.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surface p-4 lg:p-5">
      <h2 className="text-sm font-medium mb-1">Restaurer une sauvegarde complète</h2>
      <p className="text-sm text-text-dim mb-4">Choisis une archive .tar.gz créée avec « Sauvegarde complète ».</p>
      <input ref={input} type="file" accept=".tar.gz,.tgz,application/gzip" hidden
        onChange={event => { setFile(event.target.files?.[0] ?? null); setMessage(''); event.target.value = ''; }} />
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => input.current?.click()}>
        Importer une sauvegarde
      </button>
      {file && <div className="mt-4 space-y-3">
        <p className="text-sm break-words"><strong>{file.name}</strong></p>
        <p className="text-sm">Restaurer cette archive remplacera tous les relevés, les images et les paramètres de cette instance, ainsi que les préférences de ce navigateur.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void restore()}>
            {busy ? 'Restauration en cours…' : 'Confirmer la restauration'}
          </button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => setFile(null)}>Annuler</button>
        </div>
      </div>}
      <p role="status" className="mt-2 text-sm">{message}</p>
    </section>
  );
}
