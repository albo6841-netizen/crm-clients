// Tri des suggestions d'adresses (données fictives, inspirées des vraies réponses de Photon)
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../addr-rank.js');
const it = (type, name, street, housenumber, city) => ({ type, name, street, housenumber, city, ll: [32, 34.9],
  value: [[street || (type === 'street' ? name : ''), housenumber].filter(Boolean).join(' ') || name, city].filter(Boolean).join(', ') });

test('lecture du texte tapé : rue, numéro, ville', () => {
  assert.deepEqual(A.parse('המעפילים 3 אשדוד'), { street: 'המעפילים', num: '3', city: 'אשדוד' });
  assert.deepEqual(A.parse('הפרחים 44, ניצני עוז'), { street: 'הפרחים', num: '44', city: 'ניצני עוז' });
  assert.deepEqual(A.parse('הרצל'), { street: 'הרצל', num: '', city: '' });
});
test('ville tapée respectée ; rue connue sans numéro → « rue numéro, ville » proposé en premier', () => {
  const r = A.rank('המעפילים 3 אשדוד', [it('street', 'המעפילים', '', '', 'אשדוד'), it('house', '', 'המעפילים', '3', 'חולון'), it('house', '', 'המעפילים', '3', 'חיפה')]);
  assert.equal(r[0].value, 'המעפילים 3, אשדוד'); assert.ok(r[0].approx);
  assert.ok(!r.some(x => x.city === 'חולון' || x.city === 'חיפה'), 'autres villes retirées');
});
test('maison exacte en tête quand elle existe', () => {
  const r = A.rank('אוסישקין 1 נתניה', [it('street', 'אוסישקין', '', '', 'נתניה'), it('house', '', 'אוסישקין', '1', 'נתניה')]);
  assert.equal(r[0].value, 'אוסישקין 1, נתניה'); assert.ok(!r[0].approx);
});
test('village absent d\'OpenStreetMap (conseil régional) : la ville tapée est gardée, carrefours « / » retirés', () => {
  const r = A.rank('הפרחים 44 ניצני עוז', [it('street', 'הפרחים', '', '', 'מטה מועצה אזורית לב השרון'), it('house', 'הפרחים/ערוגות', 'הפרחים', '', 'מטה מועצה אזורית לב השרון'), it('house', '', 'ניסנית', '44', 'בית אריה')]);
  assert.equal(r[0].value, 'הפרחים 44, ניצני עוז');
  assert.ok(!r.some(x => x.street === 'ניסנית'), 'autre rue au même numéro retirée');
  assert.ok(!r.some(x => /\//.test(x.name)));
});
