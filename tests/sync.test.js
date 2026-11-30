// Tests de la synchronisation Morning → CRM, avec un faux Morning et une fausse base en mémoire.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createSync, verifySignature } = require('../api/_lib/sync.js');

function fakeWorld() {
  const morning = {
    clients: [
      { id: 'm-deal', name: 'לקוח א', taxId: '111111118', active: true, incomeAmount: 100, paymentAmount: 40, balanceAmount: -60 },
      { id: 'm-other', name: 'לקוח לא ב-CRM', taxId: '999999999', active: true, incomeAmount: 5, paymentAmount: 0, balanceAmount: -5 },
      { id: 'm-pinsker', name: 'לקוח ב', taxId: '222222226', active: true, incomeAmount: 10, paymentAmount: 10, balanceAmount: 0 },
    ],
    docs: {
      'm-deal': [
        { id: 'd1', type: 305, number: 1, status: 0, documentDate: '2026-08-19', amountLocal: 100, amountOpened: 60, client: { id: 'm-deal' } },
        { id: 'd2', type: 400, number: 2, status: 1, documentDate: '2026-08-20', amountLocal: 40, client: { id: 'm-deal' } },
      ],
      'm-other': [{ id: 'x1', type: 305, number: 9, status: 0, documentDate: '2026-08-01', amountLocal: 5, client: { id: 'm-other' } }],
      'm-pinsker': [{ id: 'p1', type: 320, number: 3, status: 1, documentDate: '2026-07-01', amountLocal: 10, client: { id: 'm-pinsker' } }],
    },
    calls: [],
    async listClients() { this.calls.push('listClients'); return this.clients; },
    async getClient(id) { this.calls.push('getClient:' + id); return this.clients.find(c => c.id === id); },
    async listDocs(clientId) { this.calls.push('listDocs:' + clientId); return this.docs[clientId] || []; },
    async getDoc(id) { this.calls.push('getDoc:' + id); return Object.values(this.docs).flat().find(d => d.id === id); },
    async fetchPdf(docId) { this.calls.push('pdf:' + docId); return Buffer.from('%PDF ' + docId); },
    linked: {},   // documents liés dans Morning (GET /documents/{id}/linked)
    async linkedDocs(id) { this.calls.push('linked:' + id); if (this.linked[id] instanceof Error) throw this.linked[id]; return this.linked[id] || []; },
  };
  const store = {
    customers: [{ id: 'c-deal', tax_id: '111111118' }, { id: 'c-pinsker', tax_id: '222222226' }, { id: 'c-none', tax_id: null }],
    clients: new Map(), docs: new Map(), files: new Map(), state: {},
    async listCustomers() { return this.customers; },
    async listLinked() { return [...this.clients.values()]; },
    async upsertClients(rows) { for (const r of rows) this.clients.set(r.morning_id, { ...r }); },
    async deleteClients(ids) { for (const id of ids) this.clients.delete(id); },
    async docsOfClient(mcid) { this.calls.push('docsOfClient'); return [...this.docs.values()].filter(d => d.morning_client_id === mcid); },
    async docsOfClients(mcids) { this.calls.push('docsOfClients'); return [...this.docs.values()].filter(d => mcids.includes(d.morning_client_id)); },
    calls: [],
    async docsNotOfClients(mcids) { return [...this.docs.values()].filter(d => !mcids.includes(d.morning_client_id)); },
    async upsertDocs(rows) { this.calls.push('upsertDocs'); for (const r of rows) this.docs.set(r.morning_id, { ...(this.docs.get(r.morning_id) || {}), ...r }); },
    async deleteDocs(ids) { for (const id of ids) this.docs.delete(id); },
    async docsWithoutPdf(limit) { return [...this.docs.values()].filter(d => !d.pdf_path).slice(0, limit); },
    async setPdf(id, path) { this.docs.get(id).pdf_path = path; },
    async creditsWithoutLinks(limit) { return [...this.docs.values()].filter(d => d.type === 330 && d.linked_ids == null).slice(0, limit); },
    async setLinks(id, ids) { this.docs.get(id).linked_ids = ids; },
    async uploadPdf(path, buf) { this.files.set(path, buf); },
    async removePdfs(paths) { for (const p of paths) this.files.delete(p); },
    async setState(s) { Object.assign(this.state, s); },
  };
  return { morning, store, sync: createSync({ morning, store, now: () => new Date('2026-10-30T10:00:00Z') }) };
}

test('synchro complète : seuls les clients du CRM sont copiés, avec leurs documents et PDF', async () => {
  const { morning, store, sync } = fakeWorld();
  await sync.syncAll();
  assert.deepEqual([...store.clients.keys()].sort(), ['m-deal', 'm-pinsker']);
  assert.deepEqual([...store.docs.keys()].sort(), ['d1', 'd2', 'p1']);
  assert.equal(store.docs.get('d1').customer_id, 'c-deal');
  assert.equal(store.docs.get('d1').pdf_path, 'c-deal/d1.pdf');
  assert.ok(store.files.has('c-deal/d1.pdf'));
  assert.ok(!morning.calls.includes('listDocs:m-other'), 'les documents d\'un client hors CRM ne sont jamais demandés');
  assert.ok(!morning.calls.includes('pdf:x1'));
  assert.equal(store.clients.get('m-deal').balance_amount, -60);
  assert.equal(store.state.clients, 2);
  assert.equal(store.state.documents, 3);
  assert.ok(store.state.last_ok);
});

// Rapidité (30/11) : 54 clients un par un = 69 s ; on interroge plusieurs fiches Morning en même temps
test('synchro complète : plusieurs clients interrogés en même temps, jamais plus que la limite', async () => {
  const { SYNC_CONCURRENCY } = require('../api/_lib/sync.js');
  const { morning, store, sync } = fakeWorld();
  for (let i = 0; i < 20; i++) {                    // 20 clients de plus, reliés par leur ח.פ
    const tax = String(300000000 + i);
    morning.clients.push({ id: 'm-x' + i, name: 'x' + i, taxId: tax, active: true });
    store.customers.push({ id: 'c-x' + i, tax_id: tax });
    morning.docs['m-x' + i] = [{ id: 'dx' + i, type: 305, number: 100 + i, status: 0, documentDate: '2026-09-01', amountLocal: 1, client: { id: 'm-x' + i } }];
  }
  let now = 0, max = 0;
  const slow = morning.listDocs.bind(morning);
  morning.listDocs = async id => { now++; max = Math.max(max, now); await new Promise(r => setTimeout(r, 15)); now--; return slow(id); };
  await sync.syncAll();
  assert.ok(SYNC_CONCURRENCY > 1 && SYNC_CONCURRENCY <= 10);
  assert.ok(max > 1, 'plusieurs fiches demandées en même temps');
  assert.ok(max <= SYNC_CONCURRENCY, 'jamais plus que la limite (' + max + ')');
  assert.equal(store.state.clients, 22);
  assert.equal(store.state.documents, 23);         // 3 + 20 : rien n'est perdu
});

test('synchro complète : la base reçoit les documents en un seul envoi (pas un aller-retour par client)', async () => {
  const { store, sync } = fakeWorld();
  await sync.syncAll();
  assert.equal(store.calls.filter(c => c === 'upsertDocs').length, 1);
  assert.equal(store.calls.filter(c => c === 'docsOfClient').length, 0);
  assert.equal(store.calls.filter(c => c === 'docsOfClients').length, 1);
});

test('synchro complète : si une fiche Morning échoue, rien n\'est écrit (ni changé, ni effacé)', async () => {
  const { morning, store, sync } = fakeWorld();
  await sync.syncAll();                                         // état de départ : d1 ouverte, d2 présente
  morning.docs['m-deal'] = [{ ...morning.docs['m-deal'][0], status: 2, amountOpened: 0 }];   // d1 fermée, d2 disparue
  const orig = morning.listDocs.bind(morning);
  morning.listDocs = async id => { if (id === 'm-pinsker') throw new Error('Morning 500'); return orig(id); };
  await assert.rejects(() => sync.syncAll(), /Morning 500/);
  assert.equal(store.docs.get('d1').status, 0, 'pas de mise à jour à moitié');
  assert.ok(store.docs.has('d2'), 'pas d\'effacement sur une synchro ratée');
});

test('synchro complète : si une fiche échoue, la synchro est signalée en erreur (rien n\'est annoncé comme réussi)', async () => {
  const { morning, store, sync } = fakeWorld();
  const orig = morning.listDocs.bind(morning);
  morning.listDocs = async id => { if (id === 'm-pinsker') throw new Error('Morning 500'); return orig(id); };
  await assert.rejects(() => sync.syncAll(), /Morning 500/);
  assert.ok(!store.state.last_ok);
  assert.match(store.state.last_error, /Morning 500/);
});

test('synchro d\'un seul client : ne touche que lui', async () => {
  const { morning, store, sync } = fakeWorld();
  await sync.syncAll({ customerId: 'c-deal' });
  assert.deepEqual([...store.clients.keys()], ['m-deal']);
  assert.deepEqual([...store.docs.keys()].sort(), ['d1', 'd2']);
  assert.ok(!morning.calls.includes('listDocs:m-pinsker'));
});

test('client retiré du CRM (ou ח.פ changé) : sa fiche Morning, ses documents et ses PDF sont effacés', async () => {
  const { store, sync } = fakeWorld();
  await sync.syncAll();
  store.customers = store.customers.filter(c => c.id !== 'c-pinsker');
  await sync.syncAll();
  assert.ok(!store.clients.has('m-pinsker'));
  assert.ok(!store.docs.has('p1'));
  assert.ok(!store.files.has('c-pinsker/p1.pdf'));
});

test('document disparu de Morning pour un client relié : effacé du CRM', async () => {
  const { morning, store, sync } = fakeWorld();
  await sync.syncAll();
  morning.docs['m-deal'] = morning.docs['m-deal'].filter(d => d.id !== 'd2');
  await sync.syncAll();
  assert.ok(!store.docs.has('d2'));
  assert.ok(!store.files.has('c-deal/d2.pdf'));
});

test('statut mis à jour à la synchro suivante (facture payée)', async () => {
  const { morning, store, sync } = fakeWorld();
  await sync.syncAll();
  morning.docs['m-deal'][0] = { ...morning.docs['m-deal'][0], status: 1, amountOpened: 0 };
  await sync.syncAll();
  assert.equal(store.docs.get('d1').status, 1);
  assert.equal(store.docs.get('d1').pdf_path, 'c-deal/d1.pdf', 'le PDF déjà copié est gardé');
});

test('alerte Morning (webhook) pour un client hors CRM : rien n\'est enregistré', async () => {
  const { store, sync } = fakeWorld();
  const r = await sync.onDocumentCreated('x1');
  assert.equal(r.stored, false);
  assert.equal(store.docs.size, 0);
  assert.equal(store.files.size, 0);
});

test('alerte Morning pour un client du CRM : ses documents sont mis à jour avec le PDF', async () => {
  const { store, sync } = fakeWorld();
  const r = await sync.onDocumentCreated('d2');
  assert.equal(r.stored, true);
  assert.deepEqual([...store.docs.keys()].sort(), ['d1', 'd2']);
  assert.ok(store.files.has('c-deal/d2.pdf'));
  assert.equal(store.clients.get('m-deal').balance_amount, -60);
});

test('PDF : limite par passage, la suite au passage suivant', async () => {
  const { store, sync } = fakeWorld();
  await sync.syncAll({ maxPdf: 1 });
  assert.equal(store.files.size, 1);
  await sync.syncAll({ maxPdf: 5 });
  assert.equal(store.files.size, 3);
});

// Avoir (330) créé depuis une facture dans Morning : le lien officiel est recopié dans linked_ids
function withCredit(w) {
  w.morning.docs['m-deal'].push({ id: 'z1', type: 330, number: 7001, status: 3, documentDate: '2026-11-03', amountLocal: 10, client: { id: 'm-deal' } });
  w.morning.linked.z1 = [{ id: 'd1', type: 305, number: 1, amount: 100 }, { id: 'r9', type: 400, number: 5, amount: 3 }];
  return w;
}

test('avoir : le lien vers sa facture est recopié (seulement les factures, pas les reçus)', async () => {
  const { store, sync } = withCredit(fakeWorld());
  await sync.syncAll();
  assert.deepEqual(store.docs.get('z1').linked_ids, ['d1']);
  assert.equal(store.docs.get('d1').linked_ids, undefined, 'seuls les avoirs sont interrogés');
});

test('avoir : le lien n\'est demandé à Morning qu\'une fois, et une synchro suivante ne l\'efface pas', async () => {
  const { morning, store, sync } = withCredit(fakeWorld());
  await sync.syncAll();
  await sync.syncAll();
  assert.equal(morning.calls.filter(c => c === 'linked:z1').length, 1);
  assert.deepEqual(store.docs.get('z1').linked_ids, ['d1']);
});

test('avoir sans facture liée : liste vide (vérifié, pas redemandé)', async () => {
  const { morning, store, sync } = withCredit(fakeWorld());
  morning.linked.z1 = [];
  await sync.syncAll(); await sync.syncAll();
  assert.deepEqual(store.docs.get('z1').linked_ids, []);
  assert.equal(morning.calls.filter(c => c === 'linked:z1').length, 1);
});

test('avoir : si Morning ne répond pas pour le lien, la synchro continue et réessaie la fois suivante', async () => {
  const { morning, store, sync } = withCredit(fakeWorld());
  morning.linked.z1 = new Error('Morning GET /documents : 500');
  const r = await sync.syncAll();
  assert.equal(r.clients, 2);
  assert.ok(store.files.has('c-deal/d1.pdf'), 'les PDF sont quand même copiés');
  assert.equal(store.docs.get('z1').linked_ids, undefined);
  morning.linked.z1 = [{ id: 'd1', type: 305, number: 1, amount: 100 }];
  await sync.syncAll();
  assert.deepEqual(store.docs.get('z1').linked_ids, ['d1']);
});

test('avoir : si la base refuse (colonne linked_ids pas encore créée), documents et PDF sont quand même synchronisés', async () => {
  const { store, sync } = withCredit(fakeWorld());
  store.creditsWithoutLinks = async () => { throw new Error('Base GET morning_documents : 400 column linked_ids does not exist'); };
  const r = await sync.syncAll();
  assert.equal(r.credits, 0);
  assert.equal(r.documents, 4);
  assert.ok(store.files.has('c-deal/z1.pdf'));
  assert.equal(store.state.last_error, null);
});

test('alerte Morning « avoir créé » : le lien vers la facture est recopié tout de suite', async () => {
  const { store, sync } = withCredit(fakeWorld());
  const r = await sync.onDocumentCreated('z1');
  assert.equal(r.stored, true);
  assert.deepEqual(store.docs.get('z1').linked_ids, ['d1']);
});

test('signature des alertes Morning (HMAC-SHA256 du corps brut)', () => {
  const body = Buffer.from('{"id":"d2"}');
  const good = crypto.createHmac('sha256', 's3cret').update(body).digest('hex');
  assert.equal(verifySignature(body, good, 's3cret'), true);
  assert.equal(verifySignature(body, good, 'autre'), false);
  assert.equal(verifySignature(body, undefined, 's3cret'), false);
  assert.equal(verifySignature(body, 'abc', 's3cret'), false);
});
