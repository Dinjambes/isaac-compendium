/**
 * Loads compact data/items.json and hydrates each item with resolved wiki/CDN
 * URLs plus a pre-normalized search index for sub-millisecond filtering.
 */

import { DATA_URL } from "./config.js";

/**
 * Common Isaac player search shorthand aliases mapped to canonical phrases
 * present in item descriptions/names so typing "dmg" or "hp" finds relevant items.
 */
const ALIAS_RULES = [
  [/\bdamage\b/i, "dmg dps"],
  [/\btears?\b|\bfire rate\b/i, "tears firerate rate"],
  [/\bspeed\b/i, "spd movement"],
  [/\bflight\b|\bflying\b/i, "fly wings"],
  [/\bheart container\b/i, "hp health red heart"],
  [/\bsoul heart\b/i, "blue heart spirit"],
  [/\bhoming\b/i, "purple psychic"],
  [/\breroll/i, "dice change"],
  [/\brevive|\brespawn|\bextra life/i, "1up life"],
  [/\bfamiliar\b/i, "orbital buddy baby"],
  [/\bbomb/i, "explosive blast"],
  [/\bpenny|\bpennies|\bcoin|\bnickel|\bdime/i, "money shop"],
];

export async function loadCompendiumData() {
  const res = await fetch(DATA_URL, { cache: "default" });
  if (!res.ok) {
    throw new Error(`Failed to load ${DATA_URL} (${res.status})`);
  }
  const raw = await res.json();

  const imgBase = raw.imgBase || "";
  const imgSuffix = raw.imgSuffix || "";
  const wikiBase = raw.wikiBase || "";
  const cats = raw.cats || [];
  const dlcs = raw.dlcs || [];
  const pools = raw.pools || [];
  const colors = raw.colors || [];

  const transforms = (raw.transforms || []).map((tr, idx) => ({
    ...tr,
    index: idx,
    imgUrl: tr.img ? `${imgBase}${tr.img}${imgSuffix}` : "",
    wikiUrl: tr.wiki ? `${wikiBase}${tr.wiki}` : "",
    itemIds: [],
  }));

  const byId = new Map();
  const groupCounts = { all: 0, active: 0, passive: 0, trinket: 0, card: 0, rune: 0 };

  const items = (raw.items || []).map((entry, idx) => {
    const cat = cats[entry.c] || { id: "other", name: "Other", short: "Other", group: "other" };
    const parts = entry.id.split(".");
    const numId = parseInt(parts[2] || "0", 10) || 0;
    const poolIds = entry.p || [];
    const poolNames = poolIds.map((pi) => pools[pi]).filter(Boolean);
    const trIds = entry.t || [];
    const trNames = trIds.map((ti) => transforms[ti]?.name).filter(Boolean);
    const colorIds = entry.cl || [];
    const colorPcts = entry.cp || [];
    const colorNames = colorIds.map((ci) => colors[ci]).filter(Boolean);
    const dlcName = dlcs[entry.d] || "Rebirth";

    // Track group counts for category tabs
    groupCounts.all += 1;
    if (cat.id === "active") groupCounts.active += 1;
    else if (cat.id === "passive") groupCounts.passive += 1;
    else if (cat.id === "trinket") groupCounts.trinket += 1;
    else if (cat.group === "card") groupCounts.card += 1;
    else if (cat.group === "rune") groupCounts.rune += 1;

    // Populate reverse map on transformations
    for (const ti of trIds) {
      if (transforms[ti]) transforms[ti].itemIds.push(entry.id);
    }

    const descText = entry.ds || "";
    const extraAliases = [];
    for (const [regex, alias] of ALIAS_RULES) {
      if (regex.test(descText) || regex.test(entry.qt || "")) {
        extraAliases.push(alias);
      }
    }

    const nameLower = entry.n.toLowerCase();
    const searchBlob = [
      nameLower,
      entry.id.toLowerCase(),
      `#${numId}`,
      String(numId),
      (entry.qt || "").toLowerCase(),
      descText.toLowerCase(),
      (entry.u || "").toLowerCase(),
      cat.name.toLowerCase(),
      dlcName.toLowerCase(),
      poolNames.join(" ").toLowerCase(),
      trNames.join(" ").toLowerCase(),
      colorNames.join(" ").toLowerCase(),
      (entry.r || "").toLowerCase(),
      extraAliases.join(" "),
    ].join(" ");

    const hydrated = {
      index: idx,
      id: entry.id,
      numId,
      name: entry.n,
      nameLower,
      catIndex: entry.c,
      catId: cat.id,
      catName: cat.name,
      catShort: cat.short,
      group: cat.group,
      quality: entry.q ?? null,
      repQuality: entry.qr ?? null,
      recharge: entry.r || null,
      dlcIndex: entry.d ?? 0,
      dlc: dlcName,
      quote: entry.qt || "",
      desc: descText,
      unlock: entry.u || "",
      wikiUrl: entry.w ? `${wikiBase}${entry.w}` : "",
      imgUrl: entry.i ? `${imgBase}${entry.i}${imgSuffix}` : "",
      poolIds,
      poolNames,
      trIds,
      trNames,
      colorIds,
      colorNames,
      colorPcts,
      searchBlob,
    };

    byId.set(hydrated.id, hydrated);
    return hydrated;
  });

  return {
    generated: raw.generated || "",
    cats,
    dlcs,
    pools,
    colors,
    transforms,
    items,
    byId,
    groupCounts,
  };
}
