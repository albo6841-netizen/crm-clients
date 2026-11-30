// Tests des retours clients (חזרות) : étapes, qui doit confirmer, ordre d'affichage (données fictives).
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../returns.js');

const ME = 'u-owner', SALES = 'u-sales';
// open = noté, pas traité ; handled = traité, pas encore vu par celui qui l'a noté ; closed = vu
const LIST = [
  { id: 'r1', customerId: 'c1', createdBy: SALES, createdAt: '2026-11-20T08:00:00.000Z' },                                   // ouvert, noté par le commercial
  { id: 'r2', customerId: 'c2', createdBy: SALES, createdAt: '2026-11-25T08:00:00.000Z' },                                   // ouvert, plus récent
  { id: 'r3', customerId: 'c1', createdBy: ME, createdAt: '2026-11-26T08:00:00.000Z' },                                      // ouvert, noté par moi
  { id: 'r4', customerId: 'c3', createdBy: SALES, createdAt: '2026-11-10T08:00:00.000Z', handledAt: '2026-11-28T09:00:00.000Z', handledBy: ME },  // traité par moi, le commercial doit voir
  { id: 'r5', customerId: 'c3', createdBy: ME, createdAt: '2026-11-11T08:00:00.000Z', handledAt: '2026-11-29T09:00:00.000Z', handledBy: SALES }, // traité par le commercial, je dois voir
  { id: 'r6', customerId: 'c1', createdBy: SALES, createdAt: '2026-11-01T08:00:00.000Z', handledAt: '2026-11-02T09:00:00.000Z', seenAt: '2026-11-03T09:00:00.000Z' },
  { id: 'r7', customerId: 'c2', createdBy: SALES, createdAt: '2026-11-05T08:00:00.000Z', handledAt: '2026-11-06T09:00:00.000Z', seenAt: '2026-11-07T09:00:00.000Z' },
];

test('étape : ouvert, traité (en attente du « vu »), fermé', () => {
  assert.equal(R.statusOf(LIST[0]), 'open');
  assert.equal(R.statusOf(LIST[3]), 'handled');
  assert.equal(R.statusOf(LIST[5]), 'closed');
  // « vu » sans traitement (ne devrait pas arriver) : reste ouvert, rien n'est perdu
  assert.equal(R.statusOf({ seenAt: '2026-11-01T00:00:00Z' }), 'open');
});

test('groupes : ouverts du plus ancien au plus récent ; à confirmer par moi ; en attente de l\'autre ; fermés récents d\'abord', () => {
  const g = R.groups(LIST, ME);
  assert.deepEqual(g.open.map(r => r.id), ['r1', 'r2', 'r3']);
  assert.deepEqual(g.toAck.map(r => r.id), ['r5']);        // noté par moi, traité par le commercial → je confirme
  assert.deepEqual(g.waiting.map(r => r.id), ['r4']);      // traité, c'est le commercial qui doit confirmer
  assert.deepEqual(g.closed.map(r => r.id), ['r7', 'r6']);
  // vu du commercial : l'inverse
  const s = R.groups(LIST, SALES);
  assert.deepEqual(s.toAck.map(r => r.id), ['r4']);
  assert.deepEqual(s.waiting.map(r => r.id), ['r5']);
});

test('à faire par moi : les retours notés par l\'autre à traiter + les retours que j\'ai notés et qui sont traités', () => {
  assert.equal(R.myActions(LIST, ME), 3);      // r1, r2 à traiter + r5 à confirmer (r3 est le mien : je le sais déjà)
  assert.equal(R.myActions(LIST, SALES), 2);   // r3 à traiter + r4 à confirmer
  assert.equal(R.myActions([], ME), 0);
});

test('confirmation « vu » : seulement par la personne qui a noté le retour, une fois traité', () => {
  assert.equal(R.canAck(LIST[3], SALES), true);
  assert.equal(R.canAck(LIST[3], ME), false);
  assert.equal(R.canAck(LIST[0], SALES), false);   // pas encore traité
  assert.equal(R.canAck(LIST[5], SALES), false);   // déjà vu
});

test('jours d\'attente d\'un client : le plus vieux retour ouvert, null s\'il n\'y en a pas', () => {
  assert.equal(R.openDays(LIST, 'c1', '2026-11-30'), 10);   // r1 du 20/11 (r3 plus récent)
  assert.equal(R.openDays(LIST, 'c2', '2026-11-30'), 5);
  assert.equal(R.openDays(LIST, 'c3', '2026-11-30'), null); // traités seulement
  assert.equal(R.openDays(LIST, 'c9', '2026-11-30'), null);
});

test('jour d\'un retour = jour en Israël (un retour noté à 23h30 UTC compte pour le lendemain)', () => {
  assert.equal(R.openDays([{ id: 'x', customerId: 'c', createdAt: '2026-11-29T22:30:00.000Z' }], 'c', '2026-11-30'), 0);
});

test('fiche client : ouverts d\'abord, puis en attente du « vu », puis les 3 derniers fermés', () => {
  const more = LIST.concat([
    { id: 'r8', customerId: 'c1', createdBy: SALES, createdAt: '2026-10-01T08:00:00.000Z', handledAt: '2026-10-02T09:00:00.000Z', seenAt: '2026-10-03T09:00:00.000Z' },
    { id: 'r9', customerId: 'c1', createdBy: SALES, createdAt: '2026-09-01T08:00:00.000Z', handledAt: '2026-09-02T09:00:00.000Z', seenAt: '2026-09-03T09:00:00.000Z' },
    { id: 'r10', customerId: 'c1', createdBy: SALES, createdAt: '2026-08-01T08:00:00.000Z', handledAt: '2026-08-02T09:00:00.000Z', seenAt: '2026-08-03T09:00:00.000Z' },
  ]);
  const f = R.forCustomer(more, 'c1');
  assert.deepEqual(f.active.map(r => r.id), ['r1', 'r3']);
  assert.deepEqual(f.closed.map(r => r.id), ['r6', 'r8', 'r9']);
  assert.equal(f.closedTotal, 4);
});

test('raisons : libellés en hébreu, inconnue = אחר', () => {
  assert.equal(R.reasonLabel('expired'), 'פג תוקף');
  assert.equal(R.reasonLabel('damaged'), 'פגום / שבור');
  assert.equal(R.reasonLabel('wrong'), 'טעות בהזמנה');
  assert.equal(R.reasonLabel('other'), 'אחר');
  assert.equal(R.reasonLabel('???'), 'אחר');
  assert.deepEqual(Object.keys(R.REASONS), ['expired', 'damaged', 'wrong', 'other']);
});

test('nom affiché : moi = « אני », sinon le début de l\'e-mail', () => {
  assert.equal(R.who('a@b.c', ME, ME), 'אני');
  assert.equal(R.who('yossi.sales@gmail.com', SALES, ME), 'yossi.sales');
  assert.equal(R.who('', SALES, ME), 'הצוות');
});

test('nom de fichier sûr pour le stockage : lettres/chiffres, extension gardée', () => {
  assert.equal(R.safeExt('זיכוי 123.PDF'), 'pdf');
  assert.equal(R.safeExt('photo.jpeg'), 'jpeg');
  assert.equal(R.safeExt('sans extension'), 'bin');
  assert.equal(R.safeExt('x.<script>'), 'bin');
});
