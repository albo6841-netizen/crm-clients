/* Retours clients (onglet « חזרות ») : le commercial note un retour, le bureau le traite
   (avec, si besoin, le fichier du remboursement), puis celui qui l'a noté confirme qu'il a vu.
   Utilisé par l'écran (window.Returns) et par les tests (require). */
(function (root) {
  const REASONS = { expired: 'פג תוקף', damaged: 'פגום / שבור', wrong: 'טעות בהזמנה', other: 'אחר' };
  const reasonLabel = k => REASONS[k] || REASONS.other;

  // Jour (heure d'Israël) d'un horodatage ISO, et écart en jours entre deux dates AAAA-MM-JJ
  const IL_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' });
  function localDay(iso) { const t = Date.parse(iso || ''); return isNaN(t) ? '' : IL_DAY.format(new Date(t)); }
  const dayNum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000;
  function daysBetween(from, to) { return from && to ? Math.round(dayNum(to) - dayNum(from)) : null; }

  // open = noté, pas encore traité ; handled = traité par le bureau, le commercial n'a pas encore confirmé ; closed = confirmé
  function statusOf(r) { return !r.handledAt ? 'open' : !r.seenAt ? 'handled' : 'closed'; }

  // who = { id, admin } : l'utilisateur connecté. Le bureau (administrateur) traite ;
  // « ראיתי » = TOUJOURS le commercial (pas l'administrateur), même pour un retour noté par le bureau.
  function canAck(r, who) { return statusOf(r) === 'handled' && !!who && !who.admin; }

  const byCreated = (a, b) => (a.createdAt || '').localeCompare(b.createdAt || '');
  const byHandledDesc = (a, b) => (b.handledAt || '').localeCompare(a.handledAt || '');
  const byClosedDesc = (a, b) => (b.seenAt || b.handledAt || '').localeCompare(a.seenAt || a.handledAt || '');

  function groups(list, who) {
    const all = list || [];
    return {
      open: all.filter(r => statusOf(r) === 'open').sort(byCreated),                           // le plus ancien d'abord
      toAck: all.filter(r => canAck(r, who)).sort(byHandledDesc),                              // à confirmer (commercial)
      waiting: all.filter(r => statusOf(r) === 'handled' && !canAck(r, who)).sort(byHandledDesc), // traité, le commercial doit confirmer
      closed: all.filter(r => statusOf(r) === 'closed').sort(byClosedDesc),
    };
  }

  // Ce qui attend une action de moi : le bureau traite les retours notés par d'autres ; le commercial confirme les retours traités
  function myActions(list, who) {
    if (!who) return 0;
    const all = list || [];
    return who.admin ? all.filter(r => statusOf(r) === 'open' && r.createdBy !== who.id).length
                     : all.filter(r => canAck(r, who)).length;
  }

  // Depuis combien de jours le plus vieux retour ouvert du client attend (null = aucun retour ouvert)
  function openDays(list, customerId, today) {
    const days = (list || []).filter(r => r.customerId === customerId && statusOf(r) === 'open')
      .map(r => daysBetween(localDay(r.createdAt), today)).filter(n => n != null);
    return days.length ? Math.max(...days) : null;
  }

  // Fiche client : retours en cours (ouverts puis traités) et les 3 derniers fermés
  function forCustomer(list, customerId) {
    const mine = (list || []).filter(r => r.customerId === customerId);
    const open = mine.filter(r => statusOf(r) === 'open').sort(byCreated);
    const handled = mine.filter(r => statusOf(r) === 'handled').sort(byHandledDesc);
    const closed = mine.filter(r => statusOf(r) === 'closed').sort(byClosedDesc);
    return { active: open.concat(handled), closed: closed.slice(0, 3), closedTotal: closed.length };
  }

  // Nom affiché : « אני » pour moi, sinon le début de l'e-mail
  function who(email, userId, me) {
    if (userId && userId === me) return 'אני';
    const e = String(email || '').trim();
    return e ? e.split('@')[0] : 'הצוות';
  }

  // Extension sûre pour le nom du fichier dans le stockage (le vrai nom est gardé à part)
  function safeExt(name) {
    const m = /\.([A-Za-z0-9]{1,5})$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : 'bin';
  }

  // Lignes de produits : « 2 × חלב 3% · ₪6.5 » par ligne dans le champ items (quantité et prix facultatifs).
  // Une ligne sans « × » reste telle quelle (anciens retours écrits en texte libre).
  const LINE_RE = /^\s*(\d+(?:[.,]\d+)?)\s*×\s*(.+?)\s*$/;
  const PRICE_RE = /^(.+?)\s+·\s+₪(\d+(?:\.\d+)?)$/;
  const numStr = v => { const t = String(v == null ? '' : v).trim().replace(',', '.'); return /^\d+(\.\d+)?$/.test(t) && +t > 0 ? String(+t) : ''; };
  function parseLines(text) {
    return String(text || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const m = LINE_RE.exec(l);
      if (!m) return { name: l, qty: '', price: '' };
      const p = PRICE_RE.exec(m[2]);
      return { name: p ? p[1] : m[2], qty: m[1].replace(',', '.'), price: p ? p[2] : '' };
    });
  }
  function formatLines(lines) {
    return (lines || []).map(l => ({ name: String(l.name || '').replace(/\s+/g, ' ').replace(/×/g, 'x').trim(), qty: numStr(l.qty), price: numStr(l.price) }))
      .filter(l => l.name)
      .map(l => l.qty || l.price ? (l.qty || '1') + ' × ' + l.name + (l.price ? ' · ₪' + l.price : '') : l.name).join('\n');
  }
  // Total d'un retour (lignes avec prix seulement) ; null = aucun prix
  function total(text) {
    const ls = parseLines(text).filter(l => l.price);
    return ls.length ? Math.round(ls.reduce((s, l) => s + (+l.qty || 1) * +l.price, 0) * 100) / 100 : null;
  }
  // Produits achetés par un client, d'après les lignes de ses factures Morning :
  // un produit = même nom (espaces, guillemets et majuscules ignorés) OU même vrai n° catalogue ;
  // les n° vides ou bidon (« . ») sont ignorés (ils créaient des doublons) ; prix = facture la plus récente.
  function productsOf(docs) {
    const map = new Map(), bySku = new Map(), out = [];
    const keyOf = s => s.toLowerCase().replace(/[׳'"״`]/g, '').replace(/\s+/g, ' ').trim();
    const realSku = s => { s = String(s || '').trim(); return /[0-9a-z֐-׿]/i.test(s) ? s : null; };
    const sorted = (docs || []).filter(d => Array.isArray(d.lines) && d.status !== 3 && d.status !== 4)   // 3/4 = annulée
      .sort((a, b) => String(b.doc_date || '').localeCompare(String(a.doc_date || '')));
    for (const d of sorted) for (const l of d.lines) {
      const name = String((l && l.name) || '').replace(/\s+/g, ' ').trim(); if (!name) continue;
      const key = keyOf(name), sku = realSku(l.sku);
      let p = map.get(key) || (sku && bySku.get(sku));
      if (!p) { p = { name, sku, price: l.price == null ? null : +l.price, date: d.doc_date || '', number: d.number || '', times: 1, qty: +l.qty || 0 }; out.push(p); }
      else { p.times++; p.qty += +l.qty || 0; if (!p.sku && sku) p.sku = sku; }
      map.set(key, p); if (sku && !bySku.has(sku)) bySku.set(sku, p);
    }
    return out;   // le plus récemment acheté d'abord
  }
  // Recherche pendant la frappe : tous les mots tapés doivent se trouver dans le nom (ou le n° catalogue).
  // Ordre : le nom commence par ce qui est tapé, puis un mot du nom commence par ça, puis le reste ;
  // à égalité, le produit acheté le plus souvent, puis le plus récent (ordre d'origine).
  function searchProducts(ps, q, limit = 8) {
    const norm = s => String(s || '').toLowerCase().replace(/[׳'"״]/g, '').replace(/\s+/g, ' ').trim();
    const t = norm(q); if (!t) return [];
    const words = t.split(' ');
    return (ps || []).map((p, i) => {
      const n = norm(p.name), k = n + ' ' + norm(p.sku);
      if (!words.every(w => k.includes(w))) return null;
      const rank = n.startsWith(t) ? 0 : (' ' + n).includes(' ' + words[0]) ? 1 : 2;
      return { p, i, rank };
    }).filter(Boolean)
      .sort((a, b) => a.rank - b.rank || (b.p.times || 0) - (a.p.times || 0) || a.i - b.i)
      .slice(0, limit).map(x => x.p);
  }
  // Noms de produits déjà utilisés (suggestions), du plus fréquent au moins fréquent
  function knownProducts(list) {
    const n = new Map();
    for (const r of list || []) for (const l of parseLines(r.items)) { const k = l.name; n.set(k, (n.get(k) || 0) + 1); }
    return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'he')).map(e => e[0]);
  }

  const api = { parseLines, formatLines, total, productsOf, searchProducts, knownProducts, REASONS, reasonLabel, localDay, daysBetween, statusOf, canAck, groups, myActions, openDays, forCustomer, who, safeExt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Returns = api;
})(typeof self !== 'undefined' ? self : this);
