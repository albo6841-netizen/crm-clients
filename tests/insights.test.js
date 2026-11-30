// Tests de l'historique des visites et des alertes « כדאי לשים לב » (données fictives).
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../insights.js');

const TASKS = [
  // arrêt de tournée fait
  { id: 't1', customerId: 'c1', tripId: 'trip1', type: 'route', done: true, doneAt: '2026-10-20T09:15:00.000Z', dueDate: '2026-10-20', visitNote: 'הזמנה חדשה' },
  // arrêt « pas visité » : pas une visite
  { id: 't2', customerId: 'c1', tripId: 'trip2', type: 'route', done: false, skipped: true, dueDate: '2026-10-25' },
  // visite notée depuis la fiche
  { id: 't3', customerId: 'c1', tripId: '', type: 'visit', done: true, doneAt: '2026-10-28T12:00:00.000Z', dueDate: '2026-10-28', visitNote: '' },
  // arrêt prévu, pas encore fait
  { id: 't4', customerId: 'c1', tripId: 'trip3', type: 'route', done: false, dueDate: '2026-11-03' },
  // simple tâche faite, hors tournée : pas une visite
  { id: 't5', customerId: 'c1', tripId: '', type: 'other', done: true, doneAt: '2026-10-29T08:00:00.000Z' },
  // autre client
  { id: 't6', customerId: 'c2', tripId: 'trip1', type: 'payment', done: true, doneAt: '2026-10-20T10:00:00.000Z' },
];

test('historique : arrêts faits + visites notées, la plus récente d\'abord', () => {
  const h = I.visitHistory({ id: 'c1' }, TASKS);
  assert.deepEqual(h.map(v => [v.id, v.date, v.source]), [['t3', '2026-10-28', 'manual'], ['t1', '2026-10-20', 'tour']]);
  assert.equal(h[1].note, 'הזמנה חדשה');
});

test('historique : l\'ancienne date de dernière visite de la fiche est gardée si elle n\'est pas déjà là', () => {
  const h = I.visitHistory({ id: 'c1', lastVisit: '2026-09-01' }, TASKS);
  assert.deepEqual(h.map(v => v.date), ['2026-10-28', '2026-10-20', '2026-09-01']);
  assert.equal(h[2].source, 'legacy');
  // même date qu'une visite déjà connue → pas de doublon
  assert.equal(I.visitHistory({ id: 'c1', lastVisit: '2026-10-28' }, TASKS).length, 2);
});

test('historique : date d\'une visite = jour local de la fin de visite, sinon date prévue', () => {
  const h = I.visitHistory({ id: 'c9' }, [{ id: 'x', customerId: 'c9', type: 'visit', done: true, doneAt: '', dueDate: '2026-10-01' }]);
  assert.equal(h[0].date, '2026-10-01');
});

test('dernière visite : la date la plus récente, vide si jamais visité', () => {
  assert.equal(I.lastVisit({ id: 'c1', lastVisit: '2026-09-01' }, TASKS), '2026-10-28');
  assert.equal(I.lastVisit({ id: 'c3' }, TASKS), '');
});

test('jours écoulés entre deux dates', () => {
  assert.equal(I.daysBetween('2026-10-28', '2026-11-01'), 4);
  assert.equal(I.daysBetween('', '2026-11-01'), null);
});

const STORES = [
  { id: 'a', name: 'א', gps: '32.1,34.8', lastVisit: '2026-10-25' },   // rien à signaler
  { id: 'b', name: 'ב', gps: '32.1,34.8', lastVisit: '2026-10-01' },   // pas visité depuis 31 jours
  { id: 'c', name: 'ג', gps: '', lastVisit: '2026-10-30' },            // GPS manquant
  { id: 'd', name: 'ד', gps: '32.1,34.8', lastVisit: '2026-09-01' },   // retard 45 j + pas visité 61 j → retard d'abord
  { id: 'e', name: 'ה', gps: '32.1,34.8', lastVisit: '' },             // jamais visité : pas d'alerte de visite
  { id: 'f', name: 'ו', gps: 'nimporte', lastVisit: '2026-10-30' },    // GPS illisible = manquant
];
const LATE = { d: 45, a: 10 };

test('alertes : retard ≥ 30 j, puis visite ≥ 21 j, puis GPS manquant ; une seule par client', () => {
  const s = I.suggestions({ stores: STORES, tasks: [], lateDays: id => LATE[id] || 0, today: '2026-11-01' });
  assert.deepEqual(s.map(x => [x.store.id, x.kind, x.days]), [
    ['d', 'late', 45], ['b', 'visit', 31], ['c', 'gps', null], ['f', 'gps', null]
  ]);
});

test('alertes : textes en hébreu', () => {
  const s = I.suggestions({ stores: STORES, tasks: [], lateDays: id => LATE[id] || 0, today: '2026-11-01' });
  assert.deepEqual(s.map(x => x.text), ['יתרה בפיגור של 45 ימים', 'לא בוקר כבר 31 ימים', 'חסר מיקום למפה', 'חסר מיקום למפה']);
});

test('alertes : une visite faite en tournée fait disparaître l\'alerte de visite', () => {
  const tasks = [{ id: 'v', customerId: 'b', tripId: 't', type: 'route', done: true, doneAt: '2026-10-31T09:00:00.000Z' }];
  const s = I.suggestions({ stores: STORES, tasks, lateDays: () => 0, today: '2026-11-01' });
  assert.equal(s.some(x => x.store.id === 'b'), false);
});

// Revue P2-10 : une position n'est valable que si c'est vraiment une latitude et une longitude
test('hasGps : deux nombres finis, latitude ±90, longitude ±180', () => {
  const ok = g => I.hasGps({ gps: g });
  assert.equal(ok('32.08, 34.78'), true);
  assert.equal(ok('-33.9,18.4'), true);
  assert.equal(ok('0,0'), true);                 // valable géométriquement (à contrôler côté métier)
  assert.equal(ok('999,999'), false);
  assert.equal(ok('91,34'), false);
  assert.equal(ok('32,181'), false);
  assert.equal(ok('Infinity,34'), false);
  assert.equal(ok('32.1abc,34.7'), false);
  assert.equal(ok('32,34,5'), false);
  assert.equal(ok('32'), false);
  assert.equal(ok(''), false);
});

// Revue P2-13 : la raison principale reste en tête, les autres ne sont plus cachées
test('suggestions : un seul client, raison principale + raisons secondaires', () => {
  const st = [{ id: 'z', name: 'Z', gps: '' }];
  const tasks = [{ id: 't', customerId: 'z', type: 'visit', done: true, doneAt: '2026-09-01T09:00:00Z' }];
  const s = I.suggestions({ stores: st, tasks, lateDays: () => 45, today: '2026-11-01' });
  assert.equal(s.length, 1);
  assert.equal(s[0].kind, 'late');
  assert.deepEqual(s[0].more.map(m => m.kind), ['visit', 'gps']);
  assert.equal(s[0].more[1].text, 'חסר מיקום למפה');
  const one = I.suggestions({ stores: [{ id: 'y', name: 'Y', gps: '32,34' }], tasks: [], lateDays: () => 40, today: '2026-11-01' });
  assert.deepEqual(one[0].more, []);
});

// Retours clients (חזרות) : un retour ouvert depuis 7 jours ou plus mérite une alerte
test('alertes : retour ouvert ≥ 7 j, après le retard de paiement et avant la visite', () => {
  const RET = { a: 9, b: 12, c: 6 };   // a : rien d'autre ; b : aussi pas visité 31 j ; c : 6 j = pas encore
  const s = I.suggestions({ stores: STORES, tasks: [], lateDays: id => LATE[id] || 0, returnDays: id => RET[id] ?? null, today: '2026-11-01' });
  assert.deepEqual(s.map(x => [x.store.id, x.kind, x.days]), [
    ['d', 'late', 45], ['b', 'return', 12], ['a', 'return', 9], ['c', 'gps', null], ['f', 'gps', null]
  ]);
  const b = s.find(x => x.store.id === 'b');
  assert.equal(b.text, 'חזרה פתוחה כבר 12 ימים');
  assert.deepEqual(b.more.map(m => m.kind), ['visit']);
  assert.equal(I.RETURN_DAYS, 7);
});

test('alertes : sans information sur les retours, rien ne change', () => {
  const a = I.suggestions({ stores: STORES, tasks: [], lateDays: id => LATE[id] || 0, today: '2026-11-01' });
  const b = I.suggestions({ stores: STORES, tasks: [], lateDays: id => LATE[id] || 0, returnDays: () => null, today: '2026-11-01' });
  assert.deepEqual(a.map(x => x.store.id), b.map(x => x.store.id));
});
