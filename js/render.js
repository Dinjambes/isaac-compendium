/**
 * Fast, modular DOM rendering for:
 * - Icon Grid (with optional category section headers for visual scanning)
 * - Cards view
 * - List view
 * - Sticky Desktop Inspector / Mobile Modal
 * - My Run & Transformation Progress Drawer
 */

import {
  COLOR_SWATCHES,
  QUALITY_META,
  escapeAttr,
  escapeHtml,
  getConsoleCommand,
  renderRechargeHTML,
} from "./config.js";

function renderQualityBadge(item, compact = false) {
  if (item.quality === null) return "";
  const qm = QUALITY_META[item.quality] || QUALITY_META[0];
  const repNote =
    !compact && item.repQuality !== null
      ? ` <span class="q-diff" title="Quality in Repentance before Repentance+">(Rep: Q${item.repQuality})</span>`
      : "";
  return `<span class="q-badge ${qm.cls}" title="${qm.label}">${qm.short}${repNote}</span>`;
}

function formatDescription(desc) {
  if (!desc) return '<span class="muted-xs">No description available.</span>';
  return desc
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const escaped = escapeHtml(line).replace(
        /\[Rep\+\]\s*/g,
        '<span class="rep-plus-tag" title="Added or updated in Repentance+">Rep+</span> '
      );
      return `<p>${escaped}</p>`;
    })
    .join("");
}

function renderSpriteImg(item, sizeClass = "sprite-md", eager = false) {
  if (!item.imgUrl) {
    return `<span class="sprite-fallback ${sizeClass}" aria-hidden="true">?</span>`;
  }
  // Keep default referrerpolicy (strict-origin-when-cross-origin) because static.wikia.nocookie.net
  // serves ultra-lightweight ~200B WebP assets when Referer is present and 403s when stripped.
  const loadingAttr = eager ? "eager" : "lazy";
  return `<img class="sprite ${sizeClass}" src="${escapeAttr(item.imgUrl)}" alt="${escapeAttr(item.name)}" loading="${loadingAttr}" decoding="async" width="44" height="44">`;
}

function renderGridTile(item, inRun, isPinned, eager) {
  const qCls = item.quality !== null ? `qbar-${item.quality}` : "qbar-none";
  const classes = ["tile", qCls];
  if (inRun) classes.push("in-run");
  if (isPinned) classes.push("is-pinned");

  return `
    <button
      class="${classes.join(" ")}"
      type="button"
      role="listitem"
      data-id="${escapeAttr(item.id)}"
      aria-label="${escapeAttr(item.name)}${item.quality !== null ? `, Quality ${item.quality}` : ""}"
      title="${escapeAttr(item.name)}"
    >
      ${renderSpriteImg(item, "sprite-grid", eager)}
      ${inRun ? '<span class="run-dot" title="In My Run"></span>' : ""}
    </button>
  `;
}

function renderCardItem(item, inRun, isPinned, eager) {
  const classes = ["item-card"];
  if (inRun) classes.push("in-run");
  if (isPinned) classes.push("is-pinned");
  const poolsPreview = item.poolNames
    .slice(0, 2)
    .map((p) => `<span class="mini-tag">${escapeHtml(p)}</span>`)
    .join("");
  const extraPools = item.poolNames.length > 2 ? `<span class="mini-tag">+${item.poolNames.length - 2}</span>` : "";

  return `
    <article class="${classes.join(" ")}" role="listitem" tabindex="0" data-id="${escapeAttr(item.id)}">
      <div class="card-top">
        <div class="card-icon-wrap">
          ${renderSpriteImg(item, "sprite-card", eager)}
        </div>
        <div class="card-head">
          <div class="card-title-row">
            <h3 class="card-name">${escapeHtml(item.name)}</h3>
            ${renderQualityBadge(item, true)}
          </div>
          <div class="card-meta-row">
            <span class="mono-id">#${item.numId}</span>
            <span class="meta-dot">·</span>
            <span>${escapeHtml(item.catShort)}</span>
            ${item.recharge ? `<span class="meta-dot">·</span><span class="card-charge-txt">${escapeHtml(item.recharge)}</span>` : ""}
          </div>
        </div>
      </div>
      ${item.quote ? `<p class="card-quote">“${escapeHtml(item.quote)}”</p>` : ""}
      <p class="card-desc">${escapeHtml(item.desc.replace(/\n+/g, " "))}</p>
      <div class="card-foot">
        <div class="card-tags">${poolsPreview}${extraPools}</div>
        <button class="btn-run-mini ${inRun ? "active" : ""}" type="button" data-action="toggle-run" data-id="${escapeAttr(item.id)}" title="${inRun ? "Remove from My Run" : "Add to My Run"}">
          ${inRun ? "✓ In Run" : "+ Run"}
        </button>
      </div>
    </article>
  `;
}

function renderListRow(item, inRun, isPinned, eager) {
  const classes = ["list-row"];
  if (inRun) classes.push("in-run");
  if (isPinned) classes.push("is-pinned");
  const poolsText = item.poolNames.slice(0, 3).join(", ") + (item.poolNames.length > 3 ? ` +${item.poolNames.length - 3}` : "");

  return `
    <article class="${classes.join(" ")}" role="listitem" tabindex="0" data-id="${escapeAttr(item.id)}">
      <div class="list-icon">${renderSpriteImg(item, "sprite-list", eager)}</div>
      <div class="list-main">
        <div class="list-head">
          <h3 class="list-name">${escapeHtml(item.name)}</h3>
          <span class="mono-id">${escapeHtml(item.id)}</span>
          ${renderQualityBadge(item, true)}
          <span class="cat-pill">${escapeHtml(item.catShort)}</span>
          ${item.recharge ? renderRechargeHTML(item.recharge) : ""}
          ${item.quote ? `<span class="list-quote">“${escapeHtml(item.quote)}”</span>` : ""}
        </div>
        <div class="list-desc">${formatDescription(item.desc)}</div>
        ${poolsText || item.trNames.length ? `
          <div class="list-submeta">
            ${poolsText ? `<span><strong>Pools:</strong> ${escapeHtml(poolsText)}</span>` : ""}
            ${item.trNames.length ? `<span><strong>Sets:</strong> ${escapeHtml(item.trNames.join(", "))}</span>` : ""}
          </div>
        ` : ""}
      </div>
      <div class="list-actions">
        <button class="btn-run-mini ${inRun ? "active" : ""}" type="button" data-action="toggle-run" data-id="${escapeAttr(item.id)}">
          ${inRun ? "✓ In Run" : "+ Run"}
        </button>
      </div>
    </article>
  `;
}

/**
 * Render filtered items into the main catalog container.
 * Uses chunked HTML generation for crisp performance across 1,000+ items.
 */
export function renderCatalog(container, items, { view, showSections, runTracker, pinnedId }) {
  container.dataset.view = view;
  container.className =
    view === "grid" ? "items-grid" : view === "cards" ? "items-cards" : "items-list";

  if (items.length === 0) {
    container.innerHTML = "";
    return;
  }

  const parts = [];
  let lastCatId = null;

  // Pre-count items per category when displaying grouped section headers
  let catTotals = null;
  if (showSections) {
    catTotals = new Map();
    for (const it of items) {
      catTotals.set(it.catId, (catTotals.get(it.catId) || 0) + 1);
    }
  }

  const eager = items.length <= 60;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (showSections && it.catId !== lastCatId) {
      lastCatId = it.catId;
      parts.push(
        `<div class="section-divider" role="presentation"><span>${escapeHtml(it.catName)}</span><span class="section-count">${catTotals.get(it.catId)}</span></div>`
      );
    }
    const inRun = runTracker.has(it.id);
    const isPinned = pinnedId === it.id;

    if (view === "grid") parts.push(renderGridTile(it, inRun, isPinned, eager));
    else if (view === "cards") parts.push(renderCardItem(it, inRun, isPinned, eager));
    else parts.push(renderListRow(it, inRun, isPinned, eager));
  }

  container.innerHTML = parts.join("");
}

/**
 * Render the Inspector Card (used in both desktop sticky rail and mobile modal).
 */
export function renderInspectorHTML(item, { inRun, isPinned, data }) {
  const cmd = getConsoleCommand(item.id);
  const poolButtons = item.poolIds.length
    ? item.poolIds
        .map(
          (pi) =>
            `<button class="tag-btn tag-pool" type="button" data-filter-pool="${pi}" title="Filter by ${escapeAttr(data.pools[pi])} pool">${escapeHtml(data.pools[pi])}</button>`
        )
        .join("")
    : "";

  const trButtons = item.trIds.length
    ? item.trIds
        .map((ti) => {
          const tr = data.transforms[ti];
          return `<button class="tag-btn tag-tr" type="button" data-filter-transform="${ti}" title="Show all ${escapeAttr(tr.name)} items">★ ${escapeHtml(tr.name)}</button>`;
        })
        .join("")
    : "";

  const colorDots = item.colorIds
    .map((ci) => {
      const name = data.colors[ci];
      const sw = COLOR_SWATCHES[name] || { label: name, hex: "#888" };
      return `<button class="inspector-color-dot" type="button" data-filter-color="${ci}" style="--sw:${sw.hex}" title="Filter by color: ${escapeAttr(sw.label)}" aria-label="Filter by ${escapeAttr(sw.label)}"></button>`;
    })
    .join("");

  return `
    <div class="insp-inner">
      <div class="insp-top">
        <div class="insp-sprite-box">
          ${renderSpriteImg(item, "sprite-insp")}
        </div>
        <div class="insp-title-block">
          <div class="insp-pin-row">
            <span class="cat-pill">${escapeHtml(item.catName)}</span>
            ${isPinned ? '<span class="pin-indicator" title="Click another item or press Esc to unpin">Pinned</span>' : '<span class="preview-indicator">Preview</span>'}
          </div>
          <h2 class="insp-name">${escapeHtml(item.name)}</h2>
          <div class="insp-badges">
            <span class="mono-id" title="Entity ID">${escapeHtml(item.id)}</span>
            ${renderQualityBadge(item, false)}
            <span class="dlc-badge dlc-${item.dlcIndex}">${escapeHtml(item.dlc)}</span>
          </div>
        </div>
      </div>

      ${item.recharge ? `<div class="insp-charge-row"><span class="insp-label">Recharge</span>${renderRechargeHTML(item.recharge)}</div>` : ""}

      ${item.quote ? `<blockquote class="insp-quote">“${escapeHtml(item.quote)}”</blockquote>` : ""}

      <div class="insp-desc">${formatDescription(item.desc)}</div>

      ${item.unlock ? `
        <div class="insp-block">
          <span class="insp-label">Unlock Method</span>
          <p class="insp-unlock">${escapeHtml(item.unlock)}</p>
        </div>
      ` : ""}

      ${poolButtons ? `
        <div class="insp-block">
          <span class="insp-label">Item Pools</span>
          <div class="tag-list">${poolButtons}</div>
        </div>
      ` : ""}

      ${trButtons ? `
        <div class="insp-block">
          <span class="insp-label">Transformations</span>
          <div class="tag-list">${trButtons}</div>
        </div>
      ` : ""}

      ${colorDots ? `
        <div class="insp-block insp-color-row">
          <span class="insp-label">Colors</span>
          <div class="insp-colors">${colorDots}</div>
        </div>
      ` : ""}

      <div class="insp-actions">
        <button class="btn ${inRun ? "btn-run-active" : "btn-primary"} btn-full" type="button" data-action="toggle-run" data-id="${escapeAttr(item.id)}">
          ${inRun ? "✓ Collected in My Run" : "+ Add to My Run"}
        </button>
        <div class="insp-action-row">
          ${cmd ? `<button class="btn btn-ghost btn-sm" type="button" data-copy-cmd="${escapeAttr(cmd)}" title="Copy debug console command">Copy <code>${escapeHtml(cmd)}</code></button>` : ""}
          ${item.wikiUrl ? `<a class="btn btn-ghost btn-sm" href="${escapeAttr(item.wikiUrl)}" target="_blank" rel="noopener noreferrer">Wiki.gg ↗</a>` : ""}
        </div>
      </div>
    </div>
  `;
}

/**
 * Render the My Run & Transformation progress drawer contents.
 */
export function renderRunDrawer({ transformsEl, itemsEl, countEl, summaryEl, data, runTracker }) {
  const collected = runTracker.getItems(data.byId);
  const progress = runTracker.getTransformationProgress(data.transforms, data.byId);

  countEl.textContent = String(collected.length);
  const completedCount = progress.filter((t) => t.complete).length;
  const startedCount = progress.filter((t) => !t.complete && t.have > 0).length;
  summaryEl.textContent =
    completedCount > 0
      ? `${completedCount} active${startedCount ? ` · ${startedCount} in progress` : ""}`
      : startedCount > 0
      ? `${startedCount} in progress`
      : "None started";

  // Show active & started transformations prominently, plus all others compactly
  transformsEl.innerHTML = progress
    .map((tr) => {
      const pct = Math.min(100, Math.round((tr.have / tr.need) * 100));
      const stateCls = tr.complete ? "tr-complete" : tr.have > 0 ? "tr-active" : "tr-idle";
      return `
        <button class="tr-row ${stateCls}" type="button" data-filter-transform="${tr.index}" title="Filter catalog to ${escapeAttr(tr.name)} items">
          <div class="tr-row-top">
            <span class="tr-name">${tr.complete ? "★ " : ""}${escapeHtml(tr.name)}</span>
            <span class="tr-frac">${tr.have}/${tr.need}</span>
          </div>
          <div class="tr-bar"><span class="tr-fill" style="width:${pct}%"></span></div>
          ${tr.have > 0 ? `<div class="tr-desc">${escapeHtml(tr.desc)}</div>` : ""}
        </button>
      `;
    })
    .join("");

  if (collected.length === 0) {
    itemsEl.innerHTML = `
      <div class="run-empty">
        <p>No items in your current run yet.</p>
        <p class="muted-xs">Press <strong>Shift + Click</strong> on any sprite or use <strong>+ Add to My Run</strong> in the inspector to track pickups and transformation progress.</p>
      </div>
    `;
    return;
  }

  itemsEl.innerHTML = collected
    .map(
      (it) => `
      <div class="run-item" data-id="${escapeAttr(it.id)}">
        <button class="run-item-open" type="button" data-inspect-id="${escapeAttr(it.id)}">
          ${renderSpriteImg(it, "sprite-xs")}
          <span class="run-item-info">
            <span class="run-item-name">${escapeHtml(it.name)}</span>
            <span class="run-item-meta">${escapeHtml(it.catShort)}${it.trNames.length ? ` · ${escapeHtml(it.trNames.join(", "))}` : ""}</span>
          </span>
        </button>
        <button class="icon-btn run-item-rm" type="button" data-remove-run="${escapeAttr(it.id)}" title="Remove from run" aria-label="Remove ${escapeAttr(it.name)}">&times;</button>
      </div>
    `
    )
    .join("");
}
