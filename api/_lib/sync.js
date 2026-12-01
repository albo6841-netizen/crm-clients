// Synchronisation Morning → CRM.
// Règle de sécurité : seuls les clients Morning dont le ח.פ existe dans une fiche du CRM sont copiés.
// Les documents d'un autre client ne sont jamais enregistrés, et les liens Morning ne sont jamais stockés.
const crypto = require('crypto');
const L = require('../../ledger.js');

// Vérifie la signature d'une alerte Morning : HMAC-SHA256 (hex) du corps brut, avec le secret du webhook
function verifySignature(rawBody, signature, secret) {
  if (!signature || !secret) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).digest('hex'));
  const given = Buffer.from(String(signature));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

function clientRow(link, stamp) {
  const m = link.morning;
  return {
    morning_id: m.id,
    customer_id: link.customer_id,
    name: m.name || null,
    tax_id: m.taxId || null,
    active: m.active !== false,
    income_amount: m.incomeAmount == null ? null : m.incomeAmount,
    payment_amount: m.paymentAmount == null ? null : m.paymentAmount,
    balance_amount: m.balanceAmount == null ? null : m.balanceAmount,
    synced_at: stamp
  };
}

// Annuaire (onglet « מורנינג ») : une ligne par client Morning, relié ou non au CRM.
// Pas de hidden_at / hidden_by : c'est le CRM qui les écrit (masquage), la synchro ne les touche jamais.
function directoryRow(c, stamp) {
  const t = Number(c.creationDate);
  const s = v => (v == null || String(v).trim() === '' ? null : String(v).trim());
  return {
    morning_id: c.id, name: s(c.name), tax_id: s(c.taxId), active: c.active !== false,
    address: s(c.address), city: s(c.city), zip: s(c.zip), phone: s(c.phone), mobile: s(c.mobile),
    emails: Array.isArray(c.emails) ? c.emails.filter(Boolean) : [], contact: s(c.contactPerson),
    bank_name: s(c.bankName), bank_branch: s(c.bankBranch), bank_account: s(c.bankAccount),
    balance_amount: c.balanceAmount == null ? null : Number(c.balanceAmount),
    morning_created_at: Number.isFinite(t) && t > 0 ? new Date(t * 1000).toISOString() : null,
    synced_at: stamp,
  };
}

// Fiches Morning interrogées en même temps : 54 clients un par un prenaient 69 s.
// Morning qui répond « trop de demandes » (429) est géré dans morning.js (nouvel essai après une pause).
const SYNC_CONCURRENCY = 9;

// Exécute fn sur chaque élément, au plus `limit` à la fois. Une erreur : on n'en lance plus, on attend
// celles en cours, puis on la renvoie (la synchro n'est jamais annoncée comme réussie à moitié).
async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0, failed = null;
  async function worker() {
    while (!failed && next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (e) { failed = failed || e; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failed) throw failed;
  return out;
}

// morning : accès à l'API Morning (lecture seule) ; store : base + stockage du CRM
function createSync({ morning, store, now = () => new Date() }) {
  async function removeDocs(rows) {
    if (!rows.length) return;
    const paths = rows.map(r => r.pdf_path).filter(Boolean);
    if (paths.length) await store.removePdfs(paths);
    await store.deleteDocs(rows.map(r => r.morning_id));
  }

  // Recopie tous les documents d'une fiche Morning reliée, et efface ceux qui n'y sont plus
  async function syncClientDocs(link, stamp) {
    const docs = (await morning.listDocs(link.morning.id)).filter(d => L.SYNC_TYPES.includes(d.type));
    const rows = docs.map(d => Object.assign(L.docToRow(d, link.customer_id), { morning_client_id: link.morning.id, synced_at: stamp }));
    if (rows.length) await store.upsertDocs(rows);
    const keep = new Set(rows.map(r => r.morning_id));
    await removeDocs((await store.docsOfClient(link.morning.id)).filter(d => !keep.has(d.morning_id)));
    return rows.length;
  }

  // Avoirs : recopie la facture à laquelle Morning les relie (une seule demande par avoir).
  // Si Morning ne répond pas pour un avoir, on passe au suivant : il sera redemandé au prochain passage.
  // Un échec ici (ex. : colonne linked_ids pas encore créée) n'arrête jamais la synchro des documents et des PDF.
  async function linkCredits(limit, deadline) {
    let linked = 0, todo;
    try { todo = await store.creditsWithoutLinks(limit); } catch (_) { return 0; }
    for (const d of todo) {
      if (deadline && Date.now() > deadline) break;
      let docs;
      try { docs = await morning.linkedDocs(d.morning_id); } catch (_) { continue; }
      const ids = (Array.isArray(docs) ? docs : []).filter(l => L.INVOICE_TYPES.includes(l.type) && l.id).map(l => String(l.id));
      await store.setLinks(d.morning_id, ids);
      linked++;
    }
    return linked;
  }

  // Lignes de produits des factures (pour les retours : « ce que le client a acheté, à quel prix »).
  // known = lignes déjà reçues dans la recherche Morning (sinon on ouvre la facture, une demande par facture).
  // Comme les avoirs : un échec (Morning, ou colonne lines pas encore créée) n'arrête jamais la synchro.
  async function fillLines(limit, deadline, known) {
    let todo;
    try { todo = await store.invoicesWithoutLines(limit); } catch (_) { return 0; }
    let filled = 0;
    await mapPool(todo, SYNC_CONCURRENCY, async d => {
      if (deadline && Date.now() > deadline) return;
      try {
        let lines = known && known.get(d.morning_id);
        if (!lines) lines = L.incomeLines(await morning.getDoc(d.morning_id));
        if (!lines) return;                         // rien reçu : redemandé au prochain passage
        await store.setLines(d.morning_id, lines);
        filled++;
      } catch (_) { /* redemandé au prochain passage */ }
    });
    return filled;
  }

  // Copie dans le stockage privé les PDF originaux pas encore copiés (avec une limite par passage)
  async function copyPdfs(limit, deadline) {
    let copied = 0;
    for (const d of await store.docsWithoutPdf(limit)) {
      if (deadline && Date.now() > deadline) break;
      const pdf = await morning.fetchPdf(d.morning_id);
      if (!pdf) continue;
      const path = `${d.customer_id}/${d.morning_id}.pdf`;
      await store.uploadPdf(path, pdf);
      await store.setPdf(d.morning_id, path);
      copied++;
    }
    return copied;
  }

  // Synchro de tous les clients reliés, ou d'un seul client du CRM (customerId)
  async function syncAll({ customerId, maxPdf = 1000, deadline } = {}) {
    const stamp = now().toISOString();
    try {
      const [mclients, customers] = await Promise.all([morning.listClients(), store.listCustomers()]);
      let { links, conflicts } = L.matchClients(customers, mclients);
      if (customerId) links = links.filter(l => l.customer_id === customerId);

      // 1) Morning d'abord, plusieurs fiches à la fois. Si une fiche échoue, on s'arrête AVANT d'écrire :
      //    jamais de base à moitié mise à jour, jamais d'effacement sur une synchro ratée.
      const known = new Map();                       // lignes de produits déjà présentes dans la recherche
      const perClient = await mapPool(links, SYNC_CONCURRENCY, async l =>
        (await morning.listDocs(l.morning.id)).filter(d => L.SYNC_TYPES.includes(d.type))
          .map(d => { const ls = L.incomeLines(d); if (ls) known.set(d.id, ls);
            return Object.assign(L.docToRow(d, l.customer_id), { morning_client_id: l.morning.id, synced_at: stamp }); }));
      const rows = perClient.flat();

      // 2) Fiches Morning qui ne sont plus reliées (client supprimé du CRM, ח.פ changé) → tout effacer
      const keepIds = links.map(l => l.morning.id);
      const linked = (await store.listLinked()).filter(c => !customerId || c.customer_id === customerId);
      const gone = linked.filter(c => !keepIds.includes(c.morning_id)).map(c => c.morning_id);
      if (customerId) for (const id of gone) await removeDocs(await store.docsOfClient(id));
      else await removeDocs(await store.docsNotOfClients(keepIds));
      if (gone.length) await store.deleteClients(gone);

      // 3) La base : un seul envoi pour tous les documents (au lieu d'un aller-retour par client),
      //    puis on efface ceux qui ont disparu de Morning
      if (links.length) await store.upsertClients(links.map(l => clientRow(l, stamp)));
      if (rows.length) await store.upsertDocs(rows);
      const keep = new Set(rows.map(r => r.morning_id));
      await removeDocs((await store.docsOfClients(keepIds)).filter(d => !keep.has(d.morning_id)));
      const documents = rows.length;

      // 4) Annuaire (tous les clients Morning, onglet « מורנינג ») : une panne ici n'arrête jamais les factures
      let directoryError = null;
      try {
        if (mclients.length) await store.upsertDirectory(mclients.map(c => directoryRow(c, stamp)));
        if (!customerId && mclients.length) await store.deleteDirectoryNotIn(mclients.map(c => c.id));   // jamais sur une liste vide
      } catch (e) { directoryError = String((e && e.message) || e).slice(0, 300); }

      const credits = await linkCredits(maxPdf, deadline);   // avant les PDF : une petite demande par avoir
      const lines = await fillLines(maxPdf, deadline, known);
      const pdfs = await copyPdfs(maxPdf, deadline);

      if (!customerId) {
        await store.setState({
          last_run: stamp, last_ok: stamp, clients: links.length, documents,
          last_error: conflicts.length ? 'ח.פ כפול ב-CRM: ' + conflicts.join(', ') : null
        });
      }
      return { clients: links.length, documents, credits, lines, pdfs, conflicts, directoryError };
    } catch (e) {
      try { await store.setState({ last_run: stamp, last_error: String((e && e.message) || e).slice(0, 500) }); } catch (_) { /* rien */ }
      throw e;
    }
  }

  // Alerte Morning « document créé » : met à jour le client concerné s'il est dans le CRM, sinon ignore
  async function onDocumentCreated(docId) {
    const doc = await morning.getDoc(docId);
    const mcid = doc && doc.client && doc.client.id;
    if (!mcid) return { stored: false, reason: 'document sans client' };
    const m = await morning.getClient(mcid);
    const { links } = L.matchClients(await store.listCustomers(), m ? [m] : []);
    if (!links.length) return { stored: false, reason: 'client absent du CRM' };
    const link = links[0];
    const stamp = now().toISOString();
    await store.upsertClients([clientRow(link, stamp)]);
    await syncClientDocs(link, stamp);
    const deadline = Date.now() + 40000;
    await linkCredits(20, deadline);
    await fillLines(20, deadline, new Map([[doc.id, L.incomeLines(doc)]].filter(e => e[1])));
    await copyPdfs(20, deadline);
    return { stored: true, customer_id: link.customer_id };
  }

  // Alerte Morning « client créé » : le client rejoint l'annuaire tout de suite (onglet « מורנינג »)
  async function onClientCreated(clientId) {
    const m = await morning.getClient(clientId);
    if (!m || !m.id) return { stored: false, reason: 'client introuvable' };
    await store.upsertDirectory([directoryRow(m, now().toISOString())]);
    return { stored: true };
  }

  return { syncAll, onDocumentCreated, onClientCreated };
}

module.exports = { createSync, verifySignature, mapPool, SYNC_CONCURRENCY, directoryRow };
