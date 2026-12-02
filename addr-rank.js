// Tri des suggestions d'adresses (Photon / OpenStreetMap, gratuit, sans clé) — 02/12/2026
// Le texte tapé ressemble à « rue numéro ville » : on garde la ville tapée, on met en tête la maison exacte,
// et si OpenStreetMap ne connaît que la rue, on propose « rue numéro, ville » à la position de la rue.
(function (root) {
  const fold = s => String(s || '').toLowerCase().replace(/["'״׳`\-–.,()]/g, ' ').replace(/\s+/g, ' ').trim();
  // « המעפילים 3 אשדוד » → { street:'המעפילים', num:'3', city:'אשדוד' } ; sans numéro → num ''
  function parse(q) {
    const t = String(q || '').replace(/\s*,\s*/g, ' ').replace(/\s+/g, ' ').trim();
    const m = /^(.*?\S)\s+(\d{1,4}[א-ת]?)(?:\s+(.*))?$/.exec(t);
    return m ? { street: m[1], num: m[2], city: (m[3] || '').trim() } : { street: t, num: '', city: '' };
  }
  const sameCity = (a, b) => { a = fold(a); b = fold(b); return !!a && !!b && (a === b || a.includes(b) || b.includes(a)); };
  // items : { type, name, street, housenumber, city, ll, ... } (déjà sans doublons)
  function rank(q, items) {
    const p = parse(q), out = [];
    let list = (items || []).filter(x => !/\//.test(x.name || ''));            // carrefours « רחוב/רחוב »
    const cityKnown = p.city && list.some(x => sameCity(x.city, p.city));
    if (cityKnown) list = list.filter(x => !x.city || sameCity(x.city, p.city) || x.type === 'city');
    const streetOk = x => sameCity(x.street || (x.type === 'street' ? x.name : ''), p.street);
    if (p.num) list = list.filter(x => !x.housenumber || streetOk(x));        // numéro tapé : pas les maisons d'une autre rue
    if (p.num) {
      const exact = list.filter(x => x.housenumber && String(x.housenumber) === p.num && streetOk(x));
      out.push(...exact);
      if (!exact.length) {
        const st = list.find(x => x.type === 'street' && streetOk(x)) || list.find(x => streetOk(x) && !x.housenumber);
        if (st) {
          const city = cityKnown ? st.city : (p.city || st.city);
          const street = (st.street || st.name) + ' ' + p.num;
          out.push(Object.assign({}, st, { street, city, housenumber: p.num, value: [street, city].filter(Boolean).join(', '),
            title: street, sub: (city ? city + ' · ' : '') + 'מיקום לפי הרחוב', approx: true }));
        }
      }
    }
    // ensuite : maisons, puis rues, puis lieux ; à l'intérieur, l'ordre du service
    const w = x => x.housenumber ? 0 : x.type === 'street' ? 1 : 2;
    list.map((x, i) => [x, i]).sort((a, b) => w(a[0]) - w(b[0]) || a[1] - b[1]).forEach(([x]) => out.push(x));
    const seen = new Set();
    return out.filter(x => x.value && !seen.has(x.value) && seen.add(x.value)).slice(0, 7);
  }
  const api = { parse, rank };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AddrRank = api;
})(typeof window !== 'undefined' ? window : globalThis);
