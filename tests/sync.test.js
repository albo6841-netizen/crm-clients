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
    async invoicesWithoutLines(limit) { return [...this.docs.values()].filter(d => [305, 320].includes(d.type) && d.lines == null).slice(0, limit); },
    async setLines(id, lines) { this.docs.get(id).lines = lines; },
    async uploadPdf(path, buf) { this.files.set(path, buf); },
    async removePdfs(paths) { for (const p of paths) this.files.delete(p); },
    async setState(s) { Object.assign(this.state, s); },
    directory: new Map(),   // tous les clients Morning (onglet מורנינג de l'administrateur)
    async upsertDirectory(rows) { for (const r of rows) this.directory.set(r.morning_id, { ...(this.directory.get(r.morning_id) || {}), ...r }); },
    async deleteDirectoryNotIn(ids) { for (const id of [...this.directory.keys()]) if (!ids.includes(id)) this.directory.delete(id); },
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

// Onglet « מורנינג » (administrateur) : tous les clients Morning, pour voir ceux qui manquent au CRM
test('annuaire : la synchro complète copie TOUS les clients Morning, même hors CRM, et retire ceux supprimés de Morning', async () => {
  const { morning, store, sync } = fakeWorld();
  store.directory.set('m-gone', { morning_id: 'm-gone', name: 'supprimé de Morning' });
  store.directory.set('m-other', { morning_id: 'm-other', hidden_at: '2026-11-01T00:00:00Z' });   // caché par l'administrateur
  morning.clients[1].creationDate = 1794117959;
  morning.clients[1].city = 'נתניה'; morning.clients[1].phone = '050-1'; morning.clients[1].emails = ['a@b.c']; morning.clients[1].contactPerson = 'דני';
  await sync.syncAll();
  assert.deepEqual([...store.directory.keys()].sort(), ['m-deal', 'm-other', 'm-pinsker']);
  const o = store.directory.get('m-other');
  assert.equal(o.name, 'לקוח לא ב-CRM');
  assert.equal(o.tax_id, '999999999');
  assert.equal(o.city, 'נתניה');
  assert.equal(o.phone, '050-1');
  assert.deepEqual(o.emails, ['a@b.c']);
  assert.equal(o.contact, 'דני');
  assert.equal(o.morning_created_at, new Date(1794117959 * 1000).toISOString());
  assert.equal(o.balance_amount, -5);
  assert.equal(o.active, true);
  assert.equal(o.hidden_at, '2026-11-01T00:00:00Z', 'le masquage choisi dans le CRM est gardé');
  assert.ok(!('hidden_at' in L_row(o)), 'la synchro n\'écrit jamais hidden_at');
});
const L_row = r => { const { hidden_at, ...rest } = r; void hidden_at; return rest; };

test('annuaire : la ligne envoyée par la synchro ne contient pas hidden_at (le masquage n\'est jamais écrasé)', () => {
  const { directoryRow } = require('../api/_lib/sync.js');
  const row = directoryRow({ id: 'x', name: 'n', taxId: '1', active: false, emails: null, creationDate: 'pas un nombre' }, '2026-11-30T00:00:00Z');
  assert.ok(!('hidden_at' in row) && !('hidden_by' in row));
  assert.equal(row.active, false);
  assert.deepEqual(row.emails, []);
  assert.equal(row.morning_created_at, null);
  assert.equal(row.synced_at, '2026-11-30T00:00:00Z');
});

test('annuaire : Morning renvoie une liste vide → on ne retire rien (pas d\'effacement sur une réponse douteuse)', async () => {
  const { morning, store, sync } = fakeWorld();
  store.directory.set('m-deal', { morning_id: 'm-deal', hidden_at: 'x' });
  morning.clients = [];
  await sync.syncAll();
  assert.ok(store.directory.has('m-deal'));
});

test('annuaire en panne (ex. table pas encore créée) : la synchro des factures se fait quand même', async () => {
  const { store, sync } = fakeWorld();
  store.upsertDirectory = async () => { throw new Error('relation morning_directory does not exist'); };
  const r = await sync.syncAll();
  assert.deepEqual([...store.docs.keys()].sort(), ['d1', 'd2', 'p1']);
  assert.ok(store.state.last_ok);
  assert.match(r.directoryError, /morning_directory/);
});

test('alerte Morning « client créé » : le client rejoint l\'annuaire tout de suite', async () => {
  const { morning, store, sync } = fakeWorld();
  morning.clients.push({ id: 'm-new', name: 'חדש', taxId: '555', active: true, city: 'יבנה' });
  const r = await sync.onClientCreated('m-new');
  assert.equal(r.stored, true);
  assert.equal(store.directory.get('m-new').city, 'יבנה');
  assert.ok(morning.calls.includes('getClient:m-new'));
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

// Lignes de produits des factures (01/12) : pour proposer dans les retours ce que le client a acheté et à quel prix
test('lignes de produits : prises dans la recherche Morning, sinon en ouvrant la facture ; une seule fois', async () => {
  const { morning, store, sync } = fakeWorld();
  morning.docs['m-deal'][0].income = [{ description: ' חלב  3% ', quantity: 2, price: 6.5, catalogNum: 'A1' }, { description: '', quantity: 1, price: 1 }];
  const full = { id: 'p1', type: 320, income: [{ description: 'גבינה', quantity: '1', price: '30' }] };
  morning.getDoc = async id => { morning.calls.push('getDoc:' + id); return id === 'p1' ? full : null; };
  const r = await sync.syncAll();
  assert.equal(r.lines, 2);
  assert.deepEqual(store.docs.get('d1').lines, [{ name: 'חלב 3%', qty: 2, price: 6.5, sku: 'A1' }]);
  assert.deepEqual(store.docs.get('p1').lines, [{ name: 'גבינה', qty: 1, price: 30, sku: null }]);
  assert.equal(store.docs.get('d2').lines, undefined, 'un reçu n\'a pas de lignes de produits');
  assert.ok(!morning.calls.includes('getDoc:d1'), 'déjà dans la recherche : pas de demande en plus');
  morning.calls.length = 0;
  await sync.syncAll();
  assert.ok(!morning.calls.some(c => c.startsWith('getDoc:')), 'déjà rempli : jamais redemandé');
});

test('lignes de produits : Morning ou la base en panne → la synchro des factures continue', async () => {
  const { morning, store, sync } = fakeWorld();
  morning.getDoc = async () => { throw new Error('Morning 500'); };
  let r = await sync.syncAll();
  assert.equal(r.lines, 0); assert.equal(r.documents, 3); assert.equal(store.state.last_error, null);
  assert.equal(store.docs.get('d1').lines, undefined, 'redemandé au prochain passage');
  store.invoicesWithoutLines = async () => { throw new Error('400 column lines does not exist'); };
  r = await sync.syncAll();
  assert.equal(r.lines, 0); assert.ok(store.files.has('c-deal/d1.pdf'));
});
