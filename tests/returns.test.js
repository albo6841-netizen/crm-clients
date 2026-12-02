// Tests des retours clients (חזרות) : étapes, qui doit confirmer, ordre d'affichage (données fictives).
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../returns.js');

const ME = 'u-owner', SALES = 'u-sales';
// Règle (30/11) : le bureau (administrateur) traite ; c'est TOUJOURS le commercial qui confirme « ראיתי »,
// même si le retour a été noté par le bureau. Traité par le commercial lui-même = fermé directement (base).
const OWNER = { id: ME, admin: true }, COM = { id: SALES, admin: false };
// open = noté, pas traité ; handled = traité par le bureau, le commercial n'a pas encore confirmé ; closed = confirmé
const LIST = [
  { id: 'r1', customerId: 'c1', createdBy: SALES, createdAt: '2026-11-20T08:00:00.000Z' },                                   // ouvert, noté par le commercial
  { id: 'r2', customerId: 'c2', createdBy: SALES, createdAt: '2026-11-25T08:00:00.000Z' },                                   // ouvert, plus récent
  { id: 'r3', customerId: 'c1', createdBy: ME, createdAt: '2026-11-26T08:00:00.000Z' },                                      // ouvert, noté par le bureau
  { id: 'r4', customerId: 'c3', createdBy: SALES, createdAt: '2026-11-10T08:00:00.000Z', handledAt: '2026-11-28T09:00:00.000Z', handledBy: ME },  // noté par le commercial, traité par le bureau
  { id: 'r5', customerId: 'c3', createdBy: ME, createdAt: '2026-11-11T08:00:00.000Z', handledAt: '2026-11-29T09:00:00.000Z', handledBy: ME },    // noté ET traité par le bureau : le commercial confirme quand même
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

test('groupes : ouverts du plus ancien au plus récent ; à confirmer ; en attente du commercial ; fermés récents d\'abord', () => {
  const g = R.groups(LIST, OWNER);
  assert.deepEqual(g.open.map(r => r.id), ['r1', 'r2', 'r3']);
  assert.deepEqual(g.toAck.map(r => r.id), []);              // le bureau ne confirme jamais
  assert.deepEqual(g.waiting.map(r => r.id), ['r5', 'r4']);  // traités, le commercial doit confirmer (même r5 noté par le bureau)
  assert.deepEqual(g.closed.map(r => r.id), ['r7', 'r6']);
  // vu du commercial : il confirme tous les retours traités
  const s = R.groups(LIST, COM);
  assert.deepEqual(s.toAck.map(r => r.id), ['r5', 'r4']);
  assert.deepEqual(s.waiting.map(r => r.id), []);
});

test('à faire : le bureau traite les retours notés par d\'autres ; le commercial confirme les retours traités', () => {
  assert.equal(R.myActions(LIST, OWNER), 2);   // r1, r2 à traiter (r3 est le sien : il le sait déjà)
  assert.equal(R.myActions(LIST, COM), 2);     // r4, r5 à confirmer
  assert.equal(R.myActions([], OWNER), 0);
  assert.equal(R.myActions(LIST, null), 0);
});

test('confirmation « vu » : seulement le commercial (pas l\'administrateur), une fois traité', () => {
  assert.equal(R.canAck(LIST[3], COM), true);
  assert.equal(R.canAck(LIST[4], COM), true);      // noté par le bureau : le commercial confirme quand même
  assert.equal(R.canAck(LIST[3], OWNER), false);
  assert.equal(R.canAck(LIST[0], COM), false);     // pas encore traité
  assert.equal(R.canAck(LIST[5], COM), false);     // déjà vu
  assert.equal(R.canAck(LIST[3], null), false);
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

test('lignes de produits : écrire puis relire, quantité facultative, anciens textes libres', () => {
  const txt = R.formatLines([{ name: ' חלב  3% ', qty: '2' }, { name: 'גבינה', qty: '1,5' }, { name: 'יוגורט', qty: '' }, { name: '', qty: '4' }]);
  assert.equal(txt, '2 × חלב 3%\n1.5 × גבינה\nיוגורט');
  assert.deepEqual(R.parseLines(txt), [{ name: 'חלב 3%', qty: '2', price: '' }, { name: 'גבינה', qty: '1.5', price: '' }, { name: 'יוגורט', qty: '', price: '' }]);
  assert.deepEqual(R.parseLines('2 קרטונים, תוקף 28/11'), [{ name: '2 קרטונים, תוקף 28/11', qty: '', price: '' }]);
  assert.equal(R.formatLines([{ name: 'x', qty: '0' }]), 'x');
  assert.deepEqual(R.knownProducts([{ items: '2 × חלב\n1 × גבינה' }, { items: '3 × חלב' }]), ['חלב', 'גבינה']);
});

test('lignes avec prix : écrire, relire, total', () => {
  const txt = R.formatLines([{ name: 'חלב', qty: '2', price: '6,50' }, { name: 'גבינה', qty: '', price: '30' }, { name: 'שקית', qty: '3', price: '' }]);
  assert.equal(txt, '2 × חלב · ₪6.5\n1 × גבינה · ₪30\n3 × שקית');
  assert.deepEqual(R.parseLines(txt)[0], { name: 'חלב', qty: '2', price: '6.5' });
  assert.equal(R.total(txt), 43);
  assert.equal(R.total('3 × שקית'), null);
});

test('produits du client d\'après ses factures : prix le plus récent, factures annulées ignorées', () => {
  const docs = [
    { doc_date: '2026-10-01', number: '10', status: 1, lines: [{ name: 'חלב 3%', qty: 4, price: 6, sku: 'A1' }, { name: 'לחם', qty: 2, price: 9 }] },
    { doc_date: '2026-11-15', number: '22', status: 0, lines: [{ name: 'חלב 3% 1 ליטר', qty: 2, price: 6.5, sku: 'A1' }] },
    { doc_date: '2026-11-20', number: '23', status: 4, lines: [{ name: 'עוגה', qty: 1, price: 50 }] },
    { doc_date: '2026-11-21', number: '24', status: 0, lines: null },
  ];
  const ps = R.productsOf(docs);
  assert.deepEqual(ps.map(p => [p.name, p.price, p.date, p.times, p.qty]), [['חלב 3% 1 ליטר', 6.5, '2026-11-15', 2, 6], ['לחם', 9, '2026-10-01', 1, 2]]);
});

test('produits du client : pas de doublon quand le n° catalogue est vide ou bidon (« . »)', () => {
  const docs = [
    { doc_date: '2026-11-30', number: '50591', status: 0, lines: [{ name: 'שימעון אריש אריסה קטן (20)', qty: 1 }, { name: 'שימעון אריש אריסה גדול (12)', qty: 1 }] },
    { doc_date: '2026-11-11', number: '50553', status: 0, lines: [{ name: 'שימעון  אריש אריסה קטן (20) ', qty: 2, sku: '.' }] },
  ];
  const ps = R.productsOf(docs);
  assert.deepEqual(ps.map(p => [p.name, p.number, p.times, p.qty, p.sku]), [
    ['שימעון אריש אריסה קטן (20)', '50591', 2, 3, null],
    ['שימעון אריש אריסה גדול (12)', '50591', 1, 1, null],
  ]);
});

test('recherche pendant la frappe : tous les mots, début du nom d\'abord, puis les plus achetés', () => {
  const ps = [
    { name: 'אואזיס - טרופי 330 מ״ל (24)', times: 6 },
    { name: 'טסייר – סירופ מנטה ירוקה זירו 600 מ״ל (6)', times: 9 },
    { name: 'טרופית מיץ', times: 1 },
    { name: 'ליפטון - אייס תה אפרסק 1.25 ליטר (6)', times: 2, sku: '871' },
  ];
  assert.deepEqual(R.searchProducts(ps, 'טרופ').map(p => p.name), ['טרופית מיץ', 'אואזיס - טרופי 330 מ״ל (24)']);
  assert.deepEqual(R.searchProducts(ps, 'מל 330').map(p => p.name), ['אואזיס - טרופי 330 מ״ל (24)'], 'גרש/מירכאות ignorés, mots dans n\'importe quel ordre');
  assert.deepEqual(R.searchProducts(ps, '871').map(p => p.name), ['ליפטון - אייס תה אפרסק 1.25 ליטר (6)'], 'par n° catalogue');
  assert.deepEqual(R.searchProducts(ps, '  '), []);
  assert.equal(R.searchProducts(ps, 'ל', 2).length, 2);
});
