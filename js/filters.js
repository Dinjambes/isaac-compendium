/**
 * Pure, allocation-light filtering and ranking engine.
 * Filters 1,000+ items in < 1ms per keystroke.
 */

export function createInitialFilterState() {
  return {
    query: "",
    group: "all",       // all | active | passive | trinket | card | rune
    subcat: "",         // optional specific catId inside card or rune
    qualities: new Set(), // Set<number> (0..4)
    pool: null,         // pool index or null
    transform: null,    // transformation index or null
    dlc: null,          // dlc index or null
    color: null,        // color index or null
    sort: "default",    // default | color-desc | quality-desc | quality-asc | name-asc | id-asc
  };
}

export function countActiveFilters(state) {
  let n = 0;
  if (state.qualities.size > 0) n += 1;
  if (state.pool !== null) n += 1;
  if (state.transform !== null) n += 1;
  if (state.dlc !== null) n += 1;
  if (state.color !== null) n += 1;
  return n;
}

function getColorPct(item, colorId) {
  const idx = item.colorIds.indexOf(colorId);
  if (idx === -1) return 0;
  return item.colorPcts?.[idx] ?? (idx === 0 ? 100 : 50);
}

/**
 * Filter and sort items according to the current filter state.
 */
export function filterItems(items, state) {
  const rawQuery = state.query.trim().toLowerCase();
  const tokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];
  const hasQualities = state.qualities.size > 0;

  const matched = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i];

    // 1. Category / group filter
    if (state.group !== "all") {
      if (state.group === "active" || state.group === "passive" || state.group === "trinket") {
        if (it.catId !== state.group) continue;
      } else {
        if (it.group !== state.group) continue;
        if (state.subcat && it.catId !== state.subcat) continue;
      }
    }

    // 2. Quality multi-select
    if (hasQualities) {
      if (it.quality === null || !state.qualities.has(it.quality)) continue;
    }

    // 3. Item Pool
    if (state.pool !== null && !it.poolIds.includes(state.pool)) continue;

    // 4. Transformation
    if (state.transform !== null && !it.trIds.includes(state.transform)) continue;

    // 5. DLC
    if (state.dlc !== null && it.dlcIndex !== state.dlc) continue;

    // 6. Sprite Color
    if (state.color !== null && !it.colorIds.includes(state.color)) continue;

    // 7. Multi-token search + relevance score
    let score = 0;
    if (tokens.length > 0) {
      let allMatch = true;
      for (let t = 0; t < tokens.length; t++) {
        const tok = tokens[t];
        if (!it.searchBlob.includes(tok)) {
          allMatch = false;
          break;
        }
      }
      if (!allMatch) continue;

      // Boost exact ID, exact name, prefix name, or name substring matches
      if (it.nameLower === rawQuery || it.id === rawQuery || String(it.numId) === rawQuery || `#${it.numId}` === rawQuery) {
        score = 100;
      } else if (it.nameLower.startsWith(rawQuery)) {
        score = 70;
      } else if (it.nameLower.includes(rawQuery)) {
        score = 45;
      } else if (tokens.every((tok) => it.nameLower.includes(tok))) {
        score = 35;
      } else {
        score = 10;
      }
    }

    matched.push({ item: it, score });
  }

  // Sort results
  matched.sort((a, b) => {
    if (tokens.length > 0 && state.sort === "default" && b.score !== a.score) {
      return b.score - a.score;
    }
    const ia = a.item;
    const ib = b.item;
    switch (state.sort) {
      case "color-desc": {
        if (state.color !== null) {
          const pa = getColorPct(ia, state.color);
          const pb = getColorPct(ib, state.color);
          if (pb !== pa) return pb - pa;
          const ra = ia.colorIds.indexOf(state.color);
          const rb = ib.colorIds.indexOf(state.color);
          if (ra !== rb) return ra - rb;
        }
        return ia.index - ib.index;
      }
      case "quality-desc": {
        const qa = ia.quality ?? -1;
        const qb = ib.quality ?? -1;
        if (qb !== qa) return qb - qa;
        return ia.nameLower.localeCompare(ib.nameLower);
      }
      case "quality-asc": {
        const qa = ia.quality ?? 99;
        const qb = ib.quality ?? 99;
        if (qa !== qb) return qa - qb;
        return ia.nameLower.localeCompare(ib.nameLower);
      }
      case "name-asc":
        return ia.nameLower.localeCompare(ib.nameLower);
      case "id-asc":
        if (ia.numId !== ib.numId) return ia.numId - ib.numId;
        return ia.catIndex - ib.catIndex;
      default:
        return ia.index - ib.index;
    }
  });

  return matched.map((m) => m.item);
}
