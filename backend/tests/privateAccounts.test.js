import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';

test('sessions et isolation des plans, images et restaurations entre comptes', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'heatmap-comptes-'));
  process.env.DB_PATH = path.join(root, 'legacy.db');
  process.env.HEATMAP_UPLOADS = path.join(root, 'legacy-images');
  process.env.RASTER_SCHEDULER = 'off';
  const { default: app } = await import('../src/app.js');
  const { stopWorkspaces } = await import('../src/auth/workspaces.js');
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server,'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    function auth(action, body, cookie = '') {
      return fetch(url + '/api/v1/auth/' + action, { method:'POST', headers:{'X-Heatmap-Auth':'1','Content-Type':'application/json',cookie},body:JSON.stringify(body) });
    }
    const password = 'essai de connexion privé';
    async function signup(name, extra = {}) {
      const response = await auth('register',{name,email:name+'@example.test',password,...extra});
      assert.equal(response.status,201);
      const cookie = response.headers.get('set-cookie').split(';')[0];
      assert.match(response.headers.get('set-cookie'), /HttpOnly/);
      return { cookie,...await response.json() };
    }
    const call = (user, endpoint, method = 'GET', body, headers = {}) => fetch(url + endpoint, {
      method, body, headers:{cookie:user.cookie,'X-Heatmap-Account':user.user.id,...headers},
    });
    assert.equal((await fetch(url+'/api/v1/plans')).status,401);
    assert.equal((await fetch(url+'/uploads/plans/test.png')).status,401);
    const bob = await signup('bob');
    assert.deepEqual(await (await call(bob,'/api/v1/plans')).json(),[]);
    const ownerCode = readFileSync(process.env.DB_PATH+'.accounts/code-proprietaire','utf8').trim();
    const alice = await signup('alice',{ownerCode});
    const form = new FormData();
    form.append('image',new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jKZkAAAAASUVORK5CYII=','base64')],{type:'image/png'}),'plan.png');
    const created = await call(alice,'/api/v1/plans','POST',form);
    assert.equal(created.status,201);
    const plan = await created.json();
    assert.equal((await call(alice,plan.imageUrl)).status,200);
    assert.equal((await call(bob,plan.imageUrl)).status,404);
    assert.equal((await call(bob,'/api/v1/plans/'+plan.id)).status,404);
    const backup = await call(bob,'/api/v1/backup','POST','{}',{'Content-Type':'application/vnd.heatmapper.preferences'});
    assert.equal(backup.status,200);
    const restored = await call(bob,'/api/v1/backup/restore','POST',await backup.blob(),{'Content-Type':'application/gzip','X-Heatmap-Restore':'confirm'});
    assert.equal(restored.status,200);
    assert.equal((await call(alice,'/api/v1/plans/'+plan.id)).status,200);
    assert.equal((await auth('login',{email:bob.user.email,password:'incorrect'})).status,401);
    const logged = await auth('login',{email:bob.user.email,password});
    assert.equal(logged.status,200);
    const second = logged.headers.get('set-cookie').split(';')[0];
    assert.equal((await auth('logout',{},second)).status,204);
    assert.equal((await fetch(url+'/api/v1/plans',{headers:{cookie:second}})).status,401);
    const reset = {email:bob.user.email,recoveryCode:bob.recoveryCode,password:'nouveau mot de passe de test'};
    assert.equal((await auth('recover',reset)).status,200);
    assert.equal((await auth('recover',reset)).status,400);
    assert.equal((await call(bob,'/api/v1/plans')).status,401);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await stopWorkspaces();
    rmSync(root,{recursive:true,force:true});
  }
});
