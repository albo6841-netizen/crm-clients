// Tests de la mise à jour automatique depuis Morning (Morning ne prévient pas le CRM quand un document est MODIFIÉ).
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../auto-refresh.js');

const NOW = Date.parse('2026-11-30T16:00:00.000Z');
const ago = min => new Date(NOW - min * 60000).toISOString();

test('réglages : à l\'ouverture dès 1 minute, en arrière-plan toutes les 5 minutes, une fiche toutes les 2 minutes', () => {
  assert.equal(A.ON_OPEN_MS, 60000);          // = FULL_COOLDOWN_MS du serveur
  assert.equal(A.PERIODIC_MS, 5 * 60000);
  assert.equal(A.CLIENT_EVERY_MS, 2 * 60000); // = CUSTOMER_COOLDOWN_MS du serveur
});

test('à l\'ouverture de l\'appli : mise à jour si la dernière (de n\'importe quel appareil) date d\'1 minute ou plus', () => {
  assert.equal(A.fullDue({ lastRun: null, lastTry: 0, now: NOW, everyMs: A.ON_OPEN_MS }), true);
  assert.equal(A.fullDue({ lastRun: ago(0.5), lastTry: 0, now: NOW, everyMs: A.ON_OPEN_MS }), false);
  assert.equal(A.fullDue({ lastRun: ago(1), lastTry: 0, now: NOW, everyMs: A.ON_OPEN_MS }), true);
  assert.equal(A.fullDue({ lastRun: ago(600), lastTry: 0, now: NOW, everyMs: A.ON_OPEN_MS }), true);   // ex. : la synchro de la nuit
});

test('en arrière-plan (appli restée ouverte) : toutes les 5 minutes seulement', () => {
  assert.equal(A.fullDue({ lastRun: ago(3), lastTry: 0, now: NOW, everyMs: A.PERIODIC_MS }), false);
  assert.equal(A.fullDue({ lastRun: ago(5), lastTry: 0, now: NOW, everyMs: A.PERIODIC_MS }), true);
});

test('pas de nouvel essai trop tôt après le dernier essai de cet appareil (même si le serveur a refusé)', () => {
  assert.equal(A.fullDue({ lastRun: ago(600), lastTry: NOW - 30000, now: NOW, everyMs: A.ON_OPEN_MS }), false);
  assert.equal(A.fullDue({ lastRun: ago(600), lastTry: NOW - 60000, now: NOW, everyMs: A.ON_OPEN_MS }), true);
});

test('sans durée précisée : le rythme de l\'arrière-plan (5 minutes)', () => {
  assert.equal(A.fullDue({ lastRun: ago(3), lastTry: 0, now: NOW }), false);
  assert.equal(A.fullDue({ lastRun: ago(5), lastTry: 0, now: NOW }), true);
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
