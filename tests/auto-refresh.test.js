// Tests de la mise à jour automatique depuis Morning (Morning ne prévient pas le CRM quand un document est MODIFIÉ).
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../auto-refresh.js');

const NOW = Date.parse('2026-11-30T16:00:00.000Z');
const ago = min => new Date(NOW - min * 60000).toISOString();

test('réglages : tout le monde toutes les 5 minutes, une fiche toutes les 2 minutes (comme le serveur)', () => {
  assert.equal(A.FULL_EVERY_MS, 5 * 60000);
  assert.equal(A.CLIENT_EVERY_MS, 2 * 60000);
});

test('synchro complète due : jamais faite, ou la dernière (de n\'importe quel appareil) date de 5 minutes ou plus', () => {
  assert.equal(A.fullDue({ lastRun: null, lastTry: 0, now: NOW }), true);
  assert.equal(A.fullDue({ lastRun: ago(4), lastTry: 0, now: NOW }), false);
  assert.equal(A.fullDue({ lastRun: ago(5), lastTry: 0, now: NOW }), true);
  assert.equal(A.fullDue({ lastRun: ago(600), lastTry: 0, now: NOW }), true);   // ex. : la synchro de la nuit
});

test('synchro complète : pas de nouvel essai moins de 5 minutes après le dernier essai de cet appareil (même si le serveur a refusé)', () => {
  assert.equal(A.fullDue({ lastRun: ago(600), lastTry: NOW - 60000, now: NOW }), false);
  assert.equal(A.fullDue({ lastRun: ago(600), lastTry: NOW - 5 * 60000, now: NOW }), true);
});

test('date illisible = considérée comme jamais faite (on met à jour plutôt que d\'afficher du vieux)', () => {
  assert.equal(A.fullDue({ lastRun: 'pas une date', lastTry: 0, now: NOW }), true);
});

test('fiche client à jour : toutes ses fiches Morning copiées il y a moins de 2 minutes', () => {
  assert.equal(A.clientFresh([ago(1)], NOW), true);
  assert.equal(A.clientFresh([ago(1), ago(3)], NOW), false);
  assert.equal(A.clientFresh([ago(2)], NOW), false);
  assert.equal(A.clientFresh([null], NOW), false);
  assert.equal(A.clientFresh([], NOW), false);         // pas encore reliée : on demande une synchro
});
