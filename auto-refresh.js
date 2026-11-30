/* Mise à jour automatique depuis Morning.
   Morning prévient le CRM quand un document est CRÉÉ (alerte), jamais quand il est MODIFIÉ :
   l'appli demande donc elle-même une mise à jour.
   - à l'ouverture de l'appli, au retour sur l'appli, en ouvrant כספים : dès que la dernière a 1 minute
     (= FULL_COOLDOWN_MS du serveur) → en ouvrant l'appli, les chiffres sont ceux de Morning ;
   - appli restée ouverte : toutes les 5 minutes en arrière-plan.
   Utilisé par l'écran (window.AutoRefresh) et par les tests (require). */
(function (root) {
  const ON_OPEN_MS = 60000;
  const PERIODIC_MS = 5 * 60000;
  const CLIENT_EVERY_MS = 2 * 60000;   // une fiche : comme CUSTOMER_COOLDOWN_MS du serveur

  const age = (iso, now) => { const t = Date.parse(iso || ''); return isNaN(t) ? Infinity : now - t; };

  // lastRun = dernière synchro complète (tous appareils, lue dans la base) ; lastTry = dernier essai de CET appareil (ms)
  function fullDue({ lastRun, lastTry, now, everyMs = PERIODIC_MS }) {
    if (lastTry && now - lastTry < everyMs) return false;
    return age(lastRun, now) >= everyMs;
  }

  // Une fiche client est à jour si toutes ses fiches Morning ont été copiées récemment
  function clientFresh(syncedAts, now, everyMs = CLIENT_EVERY_MS) {
    const list = syncedAts || [];
    return list.length > 0 && list.every(s => age(s, now) < everyMs);
  }

  const api = { ON_OPEN_MS, PERIODIC_MS, CLIENT_EVERY_MS, fullDue, clientFresh };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AutoRefresh = api;
})(typeof self !== 'undefined' ? self : this);
