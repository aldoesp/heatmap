import { fork } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { accountDirectory, legacyDatabase } from './accounts.js';

const workers = new Map();
function start(user) {
  const sockets = mkdtempSync(path.join(tmpdir(), 'hm-'));
  const socketPath = path.join(sockets, 'api');
  const privateRoot = path.join(accountDirectory, user.id);
  mkdirSync(privateRoot, { recursive: true, mode: 0o700 });
  const child = fork(fileURLToPath(new URL('./workspaceWorker.js', import.meta.url)), [], {
    execArgv: [], env: { ...process.env, WORKSPACE_SOCKET: socketPath,
      DB_PATH: user.legacy ? legacyDatabase : path.join(privateRoot, 'heatmap.db'),
      HEATMAP_UPLOADS: user.legacy ? (process.env.HEATMAP_UPLOADS || fileURLToPath(new URL('../../uploads/', import.meta.url))) : path.join(privateRoot, 'uploads'),
    },
  });
  const ready = new Promise((resolve, reject) => {
    child.once('message', resolve);
    child.once('error', reject);
    child.once('exit', () => reject(new Error('Espace indisponible.')));
  });
  const workspace = { child, socketPath, ready, active: 0, timer: null };
  workers.set(user.id, workspace);
  child.once('exit', () => {
    if (workers.get(user.id) === workspace) workers.delete(user.id);
    clearTimeout(workspace.timer);
    rmSync(sockets, { recursive: true, force: true });
  });
  return workspace;
}

// Chaque processus possède ses fichiers, sa connexion SQLite, ses caches et ses tâches de calcul.
export async function serveWorkspace(user, req, res, next) {
  const ws = workers.get(user.id) ?? start(user);
  ws.active++;
  clearTimeout(ws.timer);
  res.once('close', () => {
    if (--ws.active === 0) ws.timer = setTimeout(() => {
      workers.delete(user.id);
      ws.child.kill();
    }, 300000).unref();
  });
  try {
    await ws.ready;
    if (res.destroyed) return;
    const headers = { ...req.headers };
    delete headers.cookie;
    delete headers.authorization;
    delete headers.connection;
    delete headers['if-none-match'];
    delete headers['if-modified-since'];
    const upstream = http.request({ socketPath: ws.socketPath, path: req.originalUrl, method: req.method, headers }, response => {
      // Les caches HTTP du navigateur sont communs aux comptes d’une même origine.
      for (const [key, value] of Object.entries(response.headers)) {
        if (value !== undefined && !['connection','transfer-encoding','cache-control','set-cookie'].includes(key) && !key.startsWith('access-control-')) res.setHeader(key, value);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      res.statusCode = response.statusCode;
      response.on('error', () => res.destroy());
      response.pipe(res);
    });
    res.once('close', () => upstream.destroy());
    upstream.on('error', err => { if (!res.destroyed && !res.headersSent) next(err); });
    req.pipe(upstream);
  } catch (error) { next(error); }
}

export function stopWorkspaces() {
  return Promise.all([...workers.values()].map(({child}) => new Promise(resolve => {
    child.once('exit', resolve);
    child.kill();
  })));
}
