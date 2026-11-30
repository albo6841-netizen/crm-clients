// Tests de l'accès à la base pour la synchro Morning (fausse base : on vérifie les demandes envoyées).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore } = require('../api/_lib/store.js');

test('documents de plusieurs fiches : lus par pages de 1000 (limite de la base), toutes les pages', async () => {
  const urls = [];
  const all = Array.from({ length: 2345 }, (_, i) => ({ morning_id: 'd' + i, pdf_path: null, morning_client_id: 'm' + (i % 3) }));
  const fetchImpl = async url => {
    urls.push(url);
    const off = +new URL(url).searchParams.get('offset'), lim = +new URL(url).searchParams.get('limit');
    return { ok: true, text: async () => JSON.stringify(all.slice(off, off + lim)) };
  };
  const store = createStore({ key: 'sb_secret_test', url: 'https://exemple.supabase.co', fetchImpl });
  const docs = await store.docsOfClients(['m0', 'm1', 'm2']);
  assert.equal(docs.length, 2345);
  assert.equal(urls.length, 3);                              // 1000 + 1000 + 345
  assert.ok(urls.every(u => u.includes('morning_client_id=in.(m0,m1,m2)') && u.includes('order=morning_id')));
});

test('enregistrement des documents : par paquets de 200, plusieurs paquets en même temps (au plus 4), tous envoyés', async () => {
  let now = 0, max = 0; const sizes = [];
  const fetchImpl = async (url, opt) => {
    now++; max = Math.max(max, now); sizes.push(JSON.parse(opt.body).length);
    await new Promise(r => setTimeout(r, 10)); now--;
    return { ok: true, text: async () => '' };
  };
  const store = createStore({ key: 'sb_secret_test', url: 'https://exemple.supabase.co', fetchImpl });
  await store.upsertDocs(Array.from({ length: 1029 }, (_, i) => ({ morning_id: 'd' + i })));
  assert.deepEqual(sizes.slice().sort((a, b) => b - a), [200, 200, 200, 200, 200, 29]);
  assert.ok(max > 1 && max <= 4, 'en parallèle, au plus 4 (' + max + ')');
});

test('annuaire Morning : fusion (sans écraser le masquage) ; retrait seulement si la liste n\'est pas vide', async () => {
  const reqs = [];
  const fetchImpl = async (url, opt) => { reqs.push({ url, method: opt.method, prefer: opt.headers.Prefer, body: opt.body }); return { ok: true, text: async () => '' }; };
  const store = createStore({ key: 'sb_secret_test', url: 'https://exemple.supabase.co', fetchImpl });
  await store.upsertDirectory([{ morning_id: 'a', name: 'A' }]);
  assert.equal(reqs[0].method, 'POST');
  assert.ok(reqs[0].url.includes('morning_directory?on_conflict=morning_id'));
  assert.match(reqs[0].prefer, /merge-duplicates/);
  await store.deleteDirectoryNotIn([]);
  assert.equal(reqs.length, 1, 'liste vide : aucune suppression');
  await store.deleteDirectoryNotIn(['a', 'b']);
  assert.equal(reqs[1].method, 'DELETE');
  assert.ok(reqs[1].url.includes('morning_directory?morning_id=not.in.(a,b)'));
});

test('documents de plusieurs fiches : aucune fiche → aucune demande', async () => {
  let n = 0;
  const store = createStore({ key: 'sb_secret_test', url: 'https://exemple.supabase.co', fetchImpl: async () => { n++; return { ok: true, text: async () => '[]' }; } });
  assert.deepEqual(await store.docsOfClients([]), []);
  assert.equal(n, 0);
});
