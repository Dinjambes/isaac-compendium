/**
 * Static configuration, visual color swatch definitions, quality metadata,
 * and pixel-art charge bar helpers.
 */

export const DATA_URL = "data/items.json";

export const STORAGE_KEYS = {
  theme: "isaac_compendium_theme",
  view: "isaac_compendium_view",
  run: "isaac_compendium_run_v1",
  filtersOpen: "isaac_compendium_filters_open",
};

export const QUALITY_META = {
  4: { label: "Quality 4", short: "Q4", desc: "Top tier", cls: "q4" },
  3: { label: "Quality 3", short: "Q3", desc: "High", cls: "q3" },
  2: { label: "Quality 2", short: "Q2", desc: "Solid", cls: "q2" },
  1: { label: "Quality 1", short: "Q1", desc: "Situational", cls: "q1" },
  0: { label: "Quality 0", short: "Q0", desc: "Low", cls: "q0" },
};

export const COLOR_SWATCHES = {
  red: { label: "Red", hex: "#d63b3b" },
  orange: { label: "Orange", hex: "#e57f2d" },
  yellow: { label: "Yellow", hex: "#e7c442" },
  green: { label: "Green", hex: "#4fa858" },
  blue: { label: "Blue", hex: "#428ee0" },
  purple: { label: "Purple", hex: "#9b5de5" },
  pink: { label: "Pink", hex: "#e57aa6" },
  brown: { label: "Brown", hex: "#8c5b37" },
  white: { label: "White / Pale", hex: "#e8e3da" },
  black: { label: "Black / Dark", hex: "#2c2830" },
};

export const SUBCATEGORIES = {
  card: [
    { id: "tarot", label: "Major Arcana" },
    { id: "tarot-rev", label: "Reversed Tarot" },
    { id: "playing", label: "Playing Cards" },
    { id: "card-other", label: "Special Cards" },
  ],
  rune: [
    { id: "rune-left", label: "Left Runes" },
    { id: "rune-right", label: "Right Runes" },
    { id: "rune-other", label: "Other Runes" },
    { id: "soul", label: "Soul Stones" },
    { id: "consumable-other", label: "Other" },
  ],
};

/**
 * Return an Isaac debug-console `giveitem` command for an entity ID.
 */
export function getConsoleCommand(entityId) {
  const parts = entityId.split(".");
  if (parts.length !== 3) return "";
  const [, variant, sub] = parts;
  if (variant === "100") return `giveitem c${sub}`;
  if (variant === "350") return `giveitem t${sub}`;
  if (variant === "300") return `giveitem k${sub}`;
  return "";
}

/**
 * Render an inline pixel-art recharge indicator (zero extra network requests).
 */
export function renderRechargeHTML(rechargeText) {
  if (!rechargeText) return "";
  const lower = rechargeText.toLowerCase();
  const roomMatch = lower.match(/^(\d+)\s*room/);
  if (roomMatch) {
    const count = Math.min(12, Math.max(1, parseInt(roomMatch[1], 10)));
    const segs = Array.from({ length: count }, () => '<span class="charge-seg"></span>').join("");
    return `<span class="charge-meter" title="Recharge: ${escapeAttr(rechargeText)}"><span class="charge-bars count-${count}">${segs}</span><span class="charge-label">${count}r</span></span>`;
  }
  if (lower.includes("unlimited")) {
    return `<span class="charge-pill charge-unlimited" title="Unlimited use">∞ Unlimited</span>`;
  }
  if (lower.includes("one time")) {
    return `<span class="charge-pill charge-once" title="One-time use">1× Single use</span>`;
  }
  if (lower.includes("second")) {
    return `<span class="charge-pill charge-timed" title="Timed recharge: ${escapeAttr(rechargeText)}">⏱ ${escapeHtml(rechargeText)}</span>`;
  }
  return `<span class="charge-pill" title="Recharge: ${escapeAttr(rechargeText)}">${escapeHtml(rechargeText)}</span>`;
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, "&#39;");
}
