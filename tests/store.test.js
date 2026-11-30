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

test('documents de plusieurs fiches : aucune fiche → aucune demande', async () => {
  let n = 0;
  const store = createStore({ key: 'sb_secret_test', url: 'https://exemple.supabase.co', fetchImpl: async () => { n++; return { ok: true, text: async () => '[]' }; } });
  assert.deepEqual(await store.docsOfClients([]), []);
  assert.equal(n, 0);
});
