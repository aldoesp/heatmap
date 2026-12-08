import { useState } from 'react';
import { Download } from 'lucide-react';
import { downloadFullBackup } from '../../lib/api';
import { ApiError } from '../../types/api';

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function BackupExport() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function exportBackup() {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const blob = await downloadFullBackup();
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      downloadBlob(blob, `heatmapper-sauvegarde-${stamp}.tar.gz`);
      setMessage('Téléchargement de la sauvegarde lancé.');
    } catch (error) {
      setMessage(error instanceof ApiError ? error.message : 'Impossible de créer la sauvegarde complète.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surface p-4 lg:p-5">
      <h2 className="text-sm font-medium mb-1">Créer une sauvegarde complète</h2>
      <p className="text-sm text-text-dim mb-4">Télécharge tous les relevés, les images et les paramètres de cet espace.</p>
      <button type="button" className="btn-primary" disabled={busy} onClick={() => void exportBackup()}>
        <Download className="h-4 w-4" aria-hidden />
        {busy ? 'Sauvegarde en cours…' : 'Télécharger la sauvegarde'}
      </button>
      <p className="mt-2 text-sm" role="status">{message}</p>
    </section>
  );
}
