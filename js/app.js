/**
 * Main application coordinator: loads compendium data, wires fast event
 * delegation, keyboard shortcuts, filter controls, inspector pinning,
 * theme persistence, and the My Run tracker drawer.
 */

import { COLOR_SWATCHES, STORAGE_KEYS, SUBCATEGORIES, escapeHtml } from "./config.js";
import { loadCompendiumData } from "./data.js";
import { countActiveFilters, createInitialFilterState, filterItems } from "./filters.js";
import { renderCatalog, renderInspectorHTML, renderRunDrawer } from "./render.js";
import { RunTracker } from "./runTracker.js";

const $ = (id) => document.getElementById(id);

const els = {
  datasetMeta: $("dataset-meta"),
  searchInput: $("search-input"),
  searchClear: $("search-clear"),
  catTabs: $("cat-tabs"),
  subcatBar: $("subcat-bar"),
  filtersToggle: $("filters-toggle"),
  activeFilterCount: $("active-filter-count"),
  filterPanel: $("filter-panel"),
  qualityPills: $("quality-pills"),
  poolSelect: $("pool-select"),
  transformSelect: $("transform-select"),
  dlcSelect: $("dlc-select"),
  colorSwatches: $("color-swatches"),
  resetFilters: $("reset-filters"),
  sortSelect: $("sort-select"),
  resultsSummary: $("results-summary"),
  activeChips: $("active-chips"),
  itemsContainer: $("items-container"),
  emptyState: $("empty-state"),
  emptyReset: $("empty-reset"),
  inspectorCard: $("inspector-card"),
  mobileModal: $("mobile-modal"),
  mobileModalBody: $("mobile-modal-body"),
  mobileModalClose: $("mobile-modal-close"),
  runToggle: $("run-toggle"),
  runCount: $("run-count"),
  runDrawer: $("run-drawer"),
  runDrawerBackdrop: $("run-drawer-backdrop"),
  runDrawerClose: $("run-drawer-close"),
  runDrawerCount: $("run-drawer-count"),
  runTrSummary: $("run-tr-summary"),
  runTransforms: $("run-transforms"),
  runItemsList: $("run-items-list"),
  runClear: $("run-clear"),
  themeToggle: $("theme-toggle"),
  themeIcon: $("theme-icon"),
  themeLabel: $("theme-label"),
  installBtn: $("install-btn"),
  installModal: $("install-modal"),
  installModalClose: $("install-modal-close"),
  installSteps: $("install-steps"),
  installNativeBtn: $("install-native-btn"),
  installCopyUrl: $("install-copy-url"),
  toast: $("toast"),
};

let data = null;
let filteredItems = [];
const filterState = createInitialFilterState();
const runTracker = new RunTracker();

let currentView = localStorage.getItem(STORAGE_KEYS.view) || "grid";
if (!["grid", "cards", "list"].includes(currentView)) currentView = "grid";

let pinnedId = null;
let previewId = null;
let toastTimer = null;
let deferredInstallPrompt = null;

function isDesktop() {
  return window.matchMedia("(min-width: 1024px)").matches;
}

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 1900);
}

// --- Theme ---
function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.theme);
  const theme = saved === "light" ? "light" : "dark";
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  els.themeIcon.textContent = theme === "dark" ? "☀" : "☾";
  if (els.themeLabel) {
    els.themeLabel.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
  }
  try {
    localStorage.setItem(STORAGE_KEYS.theme, theme);
  } catch {
    // ignore
  }
}

// --- Add to Home Screen / PWA Install ---
function detectInstallPlatform() {
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    return "ios";
  }
  if (/Android/i.test(ua)) return "android";
  return "desktop";
}

function renderInstallInstructions() {
  const platform = detectInstallPlatform();
  const iosCard = `
    <div class="install-step-card">
      <h3>iPhone / iPad (Safari)</h3>
      <ol>
        <li>Tap the <strong>Share</strong> button in Safari&apos;s toolbar.</li>
        <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
        <li>Confirm the name and tap <strong>Add</strong>.</li>
      </ol>
    </div>
  `;
  const androidCard = `
    <div class="install-step-card">
      <h3>Android (Chrome / Edge)</h3>
      <ol>
        <li>Tap the browser <strong>&#8942; menu</strong> in the top corner.</li>
        <li>Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.</li>
        <li>Tap <strong>Add</strong> to pin the Isaac icon.</li>
      </ol>
    </div>
  `;

  if (platform === "ios") {
    els.installSteps.innerHTML = `${iosCard}<p class="install-note">Using Chrome or another iOS browser? Open this link in <strong>Safari</strong> first for the Add to Home Screen option.</p>`;
  } else if (platform === "android") {
    els.installSteps.innerHTML = `${androidCard}<p class="install-note">On Chrome/Edge over HTTPS, tapping <strong>Install App Now</strong> below adds the icon in one step.</p>`;
  } else {
    els.installSteps.innerHTML = `${iosCard}${androidCard}<p class="install-note">Open this page on your phone (or copy the link below) to pin it to your phone&apos;s home screen.</p>`;
  }
}

function openInstallModal() {
  renderInstallInstructions();
  els.installNativeBtn.hidden = !deferredInstallPrompt;
  els.installModal.hidden = false;
  document.body.classList.add("no-scroll");
}

function closeInstallModal() {
  els.installModal.hidden = true;
  if (els.mobileModal.hidden && els.runDrawer.hidden) {
    document.body.classList.remove("no-scroll");
  }
}

async function triggerNativeInstall() {
  if (!deferredInstallPrompt) {
    openInstallModal();
    return;
  }
  deferredInstallPrompt.prompt();
  try {
    const choice = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    els.installNativeBtn.hidden = true;
    if (choice?.outcome === "accepted") {
      closeInstallModal();
      els.installBtn.hidden = true;
    }
  } catch {
    openInstallModal();
  }
}

function setupInstallFeature() {
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.protocol === "http:")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  if (isStandalone) {
    els.installBtn.hidden = true;
    return;
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    els.installNativeBtn.hidden = false;
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    els.installBtn.hidden = true;
    closeInstallModal();
    showToast("Added to Home Screen!");
  });

  els.installBtn.addEventListener("click", () => {
    if (deferredInstallPrompt) triggerNativeInstall();
    else openInstallModal();
  });

  els.installNativeBtn.addEventListener("click", triggerNativeInstall);
  els.installCopyUrl.addEventListener("click", () => {
    const url = window.location.href;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(
        () => showToast("Link copied!"),
        () => showToast(url)
      );
    } else {
      showToast(url);
    }
  });
  els.installModalClose.addEventListener("click", closeInstallModal);
  els.installModal.addEventListener("click", (e) => {
    if (e.target === els.installModal) closeInstallModal();
  });
}

// --- Filters panel collapse state ---
function initFiltersPanel() {
  const saved = localStorage.getItem(STORAGE_KEYS.filtersOpen);
  const open = saved === null ? window.innerWidth >= 768 : saved === "1";
  setFiltersOpen(open, false);
}

function setFiltersOpen(open, persist = true) {
  els.filterPanel.hidden = !open;
  els.filtersToggle.setAttribute("aria-expanded", String(open));
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEYS.filtersOpen, open ? "1" : "0");
    } catch {
      // ignore
    }
  }
}

// --- Populate dynamic filter controls from loaded dataset ---
function populateFilterOptions() {
  // Tab counts
  for (const span of els.catTabs.querySelectorAll("[data-count]")) {
    const key = span.dataset.count;
    span.textContent = data.groupCounts[key] ?? "";
  }

  // Pools
  const poolFrag = document.createDocumentFragment();
  data.pools.forEach((name, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    opt.textContent = name;
    poolFrag.appendChild(opt);
  });
  els.poolSelect.appendChild(poolFrag);

  // Transformations
  const trFrag = document.createDocumentFragment();
  data.transforms.forEach((tr, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    opt.textContent = `${tr.name} (${tr.itemIds.length})`;
    trFrag.appendChild(opt);
  });
  els.transformSelect.appendChild(trFrag);

  // DLCs
  const dlcFrag = document.createDocumentFragment();
  data.dlcs.forEach((name, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    opt.textContent = name;
    dlcFrag.appendChild(opt);
  });
  els.dlcSelect.appendChild(dlcFrag);

  // Color swatches
  els.colorSwatches.innerHTML = data.colors
    .map((colorName, idx) => {
      const sw = COLOR_SWATCHES[colorName] || { label: colorName, hex: "#888" };
      return `<button class="swatch" type="button" data-color="${idx}" style="--sw:${sw.hex}" title="${sw.label}" aria-label="Color: ${sw.label}" aria-pressed="false"></button>`;
    })
    .join("");
}

function renderSubcatBar() {
  const subs = SUBCATEGORIES[filterState.group];
  if (!subs) {
    els.subcatBar.hidden = true;
    els.subcatBar.innerHTML = "";
    return;
  }
  els.subcatBar.hidden = false;
  const allBtn = `<button class="subcat-pill ${filterState.subcat === "" ? "active" : ""}" data-subcat="" type="button">All ${filterState.group === "card" ? "Cards" : "Runes & Souls"}</button>`;
  const rest = subs
    .map(
      (s) =>
        `<button class="subcat-pill ${filterState.subcat === s.id ? "active" : ""}" data-subcat="${s.id}" type="button">${escapeHtml(s.label)}</button>`
    )
    .join("");
  els.subcatBar.innerHTML = `<div class="subcat-inner">${allBtn}${rest}</div>`;
}

function syncFilterControlsUI() {
  // Tabs
  for (const btn of els.catTabs.querySelectorAll(".cat-tab")) {
    const active = btn.dataset.group === filterState.group;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  }
  renderSubcatBar();

  // Quality pills
  for (const btn of els.qualityPills.querySelectorAll(".q-pill")) {
    const q = Number(btn.dataset.q);
    btn.classList.toggle("active", filterState.qualities.has(q));
    btn.setAttribute("aria-pressed", String(filterState.qualities.has(q)));
  }

  // Selects
  els.poolSelect.value = filterState.pool === null ? "" : String(filterState.pool);
  els.transformSelect.value = filterState.transform === null ? "" : String(filterState.transform);
  els.dlcSelect.value = filterState.dlc === null ? "" : String(filterState.dlc);

  let colorSortOpt = els.sortSelect.querySelector('option[value="color-desc"]');
  if (filterState.color !== null) {
    const cname = data.colors[filterState.color];
    const label = COLOR_SWATCHES[cname]?.label || cname;
    if (!colorSortOpt) {
      colorSortOpt = document.createElement("option");
      colorSortOpt.value = "color-desc";
      els.sortSelect.insertBefore(colorSortOpt, els.sortSelect.options[1] || null);
    }
    colorSortOpt.textContent = `Sort: Color (Most ${label})`;
  } else {
    if (colorSortOpt) colorSortOpt.remove();
    if (filterState.sort === "color-desc") {
      filterState.sort = "default";
    }
  }
  els.sortSelect.value = filterState.sort;

  // Color swatches
  for (const btn of els.colorSwatches.querySelectorAll(".swatch")) {
    const active = filterState.color !== null && Number(btn.dataset.color) === filterState.color;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  }

  // Active filter count + Reset button + Chips
  const activeCount = countActiveFilters(filterState);
  els.activeFilterCount.textContent = String(activeCount);
  els.activeFilterCount.hidden = activeCount === 0;
  const hasAny = activeCount > 0 || filterState.query.trim() !== "" || filterState.group !== "all";
  els.resetFilters.hidden = !hasAny;

  renderActiveChips();
}

function renderActiveChips() {
  const chips = [];
  if (filterState.qualities.size > 0) {
    const qs = [...filterState.qualities].sort((a, b) => b - a).map((q) => `Q${q}`).join(", ");
    chips.push({ key: "qualities", label: `Quality: ${qs}` });
  }
  if (filterState.pool !== null) {
    chips.push({ key: "pool", label: `Pool: ${data.pools[filterState.pool]}` });
  }
  if (filterState.transform !== null) {
    chips.push({ key: "transform", label: `Set: ${data.transforms[filterState.transform].name}` });
  }
  if (filterState.dlc !== null) {
    chips.push({ key: "dlc", label: `DLC: ${data.dlcs[filterState.dlc]}` });
  }
  if (filterState.color !== null) {
    const cname = data.colors[filterState.color];
    chips.push({ key: "color", label: `Color: ${COLOR_SWATCHES[cname]?.label || cname}` });
  }

  els.activeChips.innerHTML = chips
    .map(
      (ch) =>
        `<button class="chip" type="button" data-clear-chip="${ch.key}">${escapeHtml(ch.label)} <span aria-hidden="true">&times;</span></button>`
    )
    .join("");
}

function setView(view) {
  currentView = view;
  try {
    localStorage.setItem(STORAGE_KEYS.view, view);
  } catch {
    // ignore
  }
  for (const btn of document.querySelectorAll(".seg-btn[data-view]")) {
    btn.classList.toggle("active", btn.dataset.view === view);
  }
  renderResults();
}

function renderResults() {
  if (!data) return;
  filteredItems = filterItems(data.items, filterState);

  const total = data.items.length;
  const shown = filteredItems.length;
  els.resultsSummary.textContent =
    shown === total
      ? `Showing all ${total.toLocaleString()} items`
      : `Showing ${shown.toLocaleString()} of ${total.toLocaleString()} items`;

  const showSections =
    filterState.sort === "default" &&
    filterState.query.trim() === "" &&
    (filterState.group === "all" || filterState.group === "card" || filterState.group === "rune") &&
    filterState.subcat === "";

  els.emptyState.hidden = shown > 0;
  renderCatalog(els.itemsContainer, filteredItems, {
    view: currentView,
    showSections,
    runTracker,
    pinnedId,
  });

  // Update desktop inspector default preview if nothing is pinned yet
  if (!pinnedId && !previewId && filteredItems.length > 0 && isDesktop()) {
    previewId = filteredItems[0].id;
    updateInspector();
  }
}

function updateInspector() {
  if (!data) return;
  const activeId = pinnedId || previewId;
  if (!activeId) return;
  const item = data.byId.get(activeId);
  if (!item) return;

  els.inspectorCard.innerHTML = renderInspectorHTML(item, {
    inRun: runTracker.has(item.id),
    isPinned: pinnedId === item.id,
    data,
  });

  if (!els.mobileModal.hidden && pinnedId === item.id) {
    els.mobileModalBody.innerHTML = renderInspectorHTML(item, {
      inRun: runTracker.has(item.id),
      isPinned: true,
      data,
    });
  }
}

function openMobileModal(item) {
  els.mobileModalBody.innerHTML = renderInspectorHTML(item, {
    inRun: runTracker.has(item.id),
    isPinned: true,
    data,
  });
  els.mobileModal.hidden = false;
  document.body.classList.add("no-scroll");
}

function closeMobileModal() {
  els.mobileModal.hidden = true;
  document.body.classList.remove("no-scroll");
}

function setPinnedItem(id, openModalOnMobile = true) {
  const prev = pinnedId;
  pinnedId = id;
  previewId = id;

  // Update pinned visual highlight directly without full catalog re-render
  if (prev) {
    const oldEl = els.itemsContainer.querySelector(`[data-id="${CSS.escape(prev)}"]`);
    if (oldEl) oldEl.classList.remove("is-pinned");
  }
  if (id) {
    const newEl = els.itemsContainer.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (newEl) newEl.classList.add("is-pinned");
    const item = data.byId.get(id);
    if (item) {
      updateInspector();
      if (openModalOnMobile && !isDesktop()) {
        openMobileModal(item);
      }
    }
  }
}

function updateRunUI() {
  els.runCount.textContent = String(runTracker.size);
  const progress = runTracker.getTransformationProgress(data.transforms, data.byId);
  const hasComplete = progress.some((t) => t.complete);
  const hasNear = progress.some((t) => !t.complete && t.have >= t.need - 1);
  els.runToggle.classList.toggle("has-complete", hasComplete);
  els.runToggle.classList.toggle("has-near", !hasComplete && hasNear);

  renderRunDrawer({
    transformsEl: els.runTransforms,
    itemsEl: els.runItemsList,
    countEl: els.runDrawerCount,
    summaryEl: els.runTrSummary,
    data,
    runTracker,
  });
}

function toggleRunItem(id) {
  const item = data.byId.get(id);
  if (!item) return;
  const added = runTracker.toggle(id);

  // Sync catalog element state cleanly without rebuilding 1,000 nodes
  const el = els.itemsContainer.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (el) {
    el.classList.toggle("in-run", added);
    if (currentView === "grid") {
      const existingDot = el.querySelector(".run-dot");
      if (added && !existingDot) {
        const dot = document.createElement("span");
        dot.className = "run-dot";
        dot.title = "In My Run";
        el.appendChild(dot);
      } else if (!added && existingDot) {
        existingDot.remove();
      }
    } else {
      const btn = el.querySelector('[data-action="toggle-run"]');
      if (btn) {
        btn.classList.toggle("active", added);
        btn.textContent = added ? "✓ In Run" : "+ Run";
      }
    }
  }

  updateRunUI();
  updateInspector();

  // Check if a transformation just completed!
  if (added && item.trIds.length > 0) {
    const progress = runTracker.getTransformationProgress(data.transforms, data.byId);
    const completedNow = progress.find(
      (tr) => item.trIds.includes(tr.index) && tr.have === tr.need
    );
    if (completedNow) {
      showToast(`★ Transformation unlocked: ${completedNow.name}!`);
      return;
    }
  }
  showToast(added ? `Added ${item.name} to My Run` : `Removed ${item.name} from My Run`);
}

function openRunDrawer() {
  updateRunUI();
  els.runDrawer.hidden = false;
  els.runDrawerBackdrop.hidden = false;
  document.body.classList.add("no-scroll");
}

function closeRunDrawer() {
  els.runDrawer.hidden = true;
  els.runDrawerBackdrop.hidden = true;
  document.body.classList.remove("no-scroll");
}

function resetAllFilters() {
  filterState.query = "";
  filterState.group = "all";
  filterState.subcat = "";
  filterState.qualities.clear();
  filterState.pool = null;
  filterState.transform = null;
  filterState.dlc = null;
  filterState.color = null;
  filterState.sort = "default";

  els.searchInput.value = "";
  els.searchClear.hidden = true;
  syncFilterControlsUI();
  renderResults();
}

function applyQuickFilterFromInspector(target) {
  const poolBtn = target.closest("[data-filter-pool]");
  if (poolBtn) {
    filterState.pool = Number(poolBtn.dataset.filterPool);
    filterState.group = "all";
    filterState.subcat = "";
    syncFilterControlsUI();
    renderResults();
    closeMobileModal();
    showToast(`Filtered by pool: ${data.pools[filterState.pool]}`);
    return true;
  }

  const trBtn = target.closest("[data-filter-transform]");
  if (trBtn) {
    filterState.transform = Number(trBtn.dataset.filterTransform);
    filterState.group = "all";
    filterState.subcat = "";
    syncFilterControlsUI();
    renderResults();
    closeMobileModal();
    closeRunDrawer();
    showToast(`Filtered by set: ${data.transforms[filterState.transform].name}`);
    return true;
  }

  const colorBtn = target.closest("[data-filter-color]");
  if (colorBtn) {
    filterState.color = Number(colorBtn.dataset.filterColor);
    filterState.sort = "color-desc";
    syncFilterControlsUI();
    renderResults();
    closeMobileModal();
    const cname = data.colors[filterState.color];
    showToast(`Filtered by color: ${COLOR_SWATCHES[cname]?.label || cname}`);
    return true;
  }

  const copyBtn = target.closest("[data-copy-cmd]");
  if (copyBtn) {
    const cmd = copyBtn.dataset.copyCmd;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(cmd).then(
        () => showToast(`Copied: ${cmd}`),
        () => showToast(cmd)
      );
    } else {
      showToast(cmd);
    }
    return true;
  }

  const runBtn = target.closest('[data-action="toggle-run"]');
  if (runBtn) {
    toggleRunItem(runBtn.dataset.id);
    return true;
  }

  return false;
}

function bindEvents() {
  // Search input (instant — no heavy debounce needed because filterItems takes <1ms)
  els.searchInput.addEventListener("input", () => {
    filterState.query = els.searchInput.value;
    els.searchClear.hidden = filterState.query === "";
    syncFilterControlsUI();
    renderResults();
  });

  els.searchClear.addEventListener("click", () => {
    filterState.query = "";
    els.searchInput.value = "";
    els.searchClear.hidden = true;
    syncFilterControlsUI();
    renderResults();
    els.searchInput.focus();
  });

  // Category tabs
  els.catTabs.addEventListener("click", (e) => {
    const btn = e.target.closest(".cat-tab");
    if (!btn) return;
    filterState.group = btn.dataset.group;
    filterState.subcat = "";
    syncFilterControlsUI();
    renderResults();
  });

  // Sub-category bar
  els.subcatBar.addEventListener("click", (e) => {
    const btn = e.target.closest(".subcat-pill");
    if (!btn) return;
    filterState.subcat = btn.dataset.subcat;
    syncFilterControlsUI();
    renderResults();
  });

  // Filters toggle
  els.filtersToggle.addEventListener("click", () => {
    setFiltersOpen(els.filterPanel.hidden);
  });

  // Quality multi-select pills
  els.qualityPills.addEventListener("click", (e) => {
    const btn = e.target.closest(".q-pill");
    if (!btn) return;
    const q = Number(btn.dataset.q);
    if (filterState.qualities.has(q)) filterState.qualities.delete(q);
    else filterState.qualities.add(q);
    syncFilterControlsUI();
    renderResults();
  });

  // Pool / Transformation / DLC / Sort selects
  els.poolSelect.addEventListener("change", () => {
    filterState.pool = els.poolSelect.value === "" ? null : Number(els.poolSelect.value);
    syncFilterControlsUI();
    renderResults();
  });

  els.transformSelect.addEventListener("change", () => {
    filterState.transform = els.transformSelect.value === "" ? null : Number(els.transformSelect.value);
    syncFilterControlsUI();
    renderResults();
  });

  els.dlcSelect.addEventListener("change", () => {
    filterState.dlc = els.dlcSelect.value === "" ? null : Number(els.dlcSelect.value);
    syncFilterControlsUI();
    renderResults();
  });

  els.sortSelect.addEventListener("change", () => {
    filterState.sort = els.sortSelect.value;
    renderResults();
  });

  // Color swatches (toggle on/off)
  els.colorSwatches.addEventListener("click", (e) => {
    const btn = e.target.closest(".swatch");
    if (!btn) return;
    const ci = Number(btn.dataset.color);
    if (filterState.color === ci) {
      filterState.color = null;
    } else {
      filterState.color = ci;
      filterState.sort = "color-desc";
    }
    syncFilterControlsUI();
    renderResults();
  });

  // Active chips removal
  els.activeChips.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-clear-chip]");
    if (!btn) return;
    const key = btn.dataset.clearChip;
    if (key === "qualities") filterState.qualities.clear();
    else filterState[key] = null;
    syncFilterControlsUI();
    renderResults();
  });

  // Reset filters
  els.resetFilters.addEventListener("click", resetAllFilters);
  els.emptyReset.addEventListener("click", resetAllFilters);

  // View mode switch
  for (const btn of document.querySelectorAll(".seg-btn[data-view]")) {
    btn.classList.toggle("active", btn.dataset.view === currentView);
    btn.addEventListener("click", () => setView(btn.dataset.view));
  }

  // Catalog single-listener event delegation (hover preview, click pin, Shift+click run toggle)
  els.itemsContainer.addEventListener("mouseover", (e) => {
    if (pinnedId || !isDesktop()) return;
    const itemEl = e.target.closest("[data-id]");
    if (!itemEl) return;
    const id = itemEl.dataset.id;
    if (id && id !== previewId) {
      previewId = id;
      updateInspector();
    }
  });

  els.itemsContainer.addEventListener("focusin", (e) => {
    if (pinnedId || !isDesktop()) return;
    const itemEl = e.target.closest("[data-id]");
    if (!itemEl) return;
    const id = itemEl.dataset.id;
    if (id && id !== previewId) {
      previewId = id;
      updateInspector();
    }
  });

  els.itemsContainer.addEventListener("click", (e) => {
    const runBtn = e.target.closest('[data-action="toggle-run"]');
    if (runBtn) {
      e.stopPropagation();
      toggleRunItem(runBtn.dataset.id);
      return;
    }

    const itemEl = e.target.closest("[data-id]");
    if (!itemEl) return;
    const id = itemEl.dataset.id;
    if (!id) return;

    if (e.shiftKey) {
      e.preventDefault();
      toggleRunItem(id);
      return;
    }

    if (pinnedId === id && isDesktop()) {
      setPinnedItem(null, false);
      previewId = id;
      updateInspector();
    } else {
      setPinnedItem(id, true);
    }
  });

  // Graceful image fallback (capture error phase since img error doesn't bubble)
  document.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (img && img.tagName === "IMG" && img.classList.contains("sprite")) {
        img.classList.add("sprite-broken");
      }
    },
    true
  );

  // Inspector & Mobile Modal clicks
  els.inspectorCard.addEventListener("click", (e) => applyQuickFilterFromInspector(e.target));
  els.mobileModalBody.addEventListener("click", (e) => applyQuickFilterFromInspector(e.target));
  els.mobileModalClose.addEventListener("click", closeMobileModal);
  els.mobileModal.addEventListener("click", (e) => {
    if (e.target === els.mobileModal) closeMobileModal();
  });

  // Run Drawer
  els.runToggle.addEventListener("click", () => {
    if (els.runDrawer.hidden) openRunDrawer();
    else closeRunDrawer();
  });
  els.runDrawerClose.addEventListener("click", closeRunDrawer);
  els.runDrawerBackdrop.addEventListener("click", closeRunDrawer);
  els.runClear.addEventListener("click", () => {
    if (runTracker.size === 0) return;
    runTracker.clear();
    updateRunUI();
    renderResults();
    updateInspector();
    showToast("Started a fresh run");
  });
  els.runTransforms.addEventListener("click", (e) => applyQuickFilterFromInspector(e.target));
  els.runItemsList.addEventListener("click", (e) => {
    const rm = e.target.closest("[data-remove-run]");
    if (rm) {
      toggleRunItem(rm.dataset.removeRun);
      return;
    }
    const open = e.target.closest("[data-inspect-id]");
    if (open) {
      closeRunDrawer();
      setPinnedItem(open.dataset.inspectId, true);
    }
  });

  // Theme toggle
  els.themeToggle.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(next);
  });

  // Global keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

    if (e.key === "Escape") {
      if (!els.installModal.hidden) {
        closeInstallModal();
      } else if (!els.mobileModal.hidden) {
        closeMobileModal();
      } else if (!els.runDrawer.hidden) {
        closeRunDrawer();
      } else if (isTyping && filterState.query) {
        filterState.query = "";
        els.searchInput.value = "";
        els.searchClear.hidden = true;
        syncFilterControlsUI();
        renderResults();
      } else if (pinnedId) {
        setPinnedItem(null, false);
        updateInspector();
      }
      return;
    }

    if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === "/") {
      e.preventDefault();
      els.searchInput.focus();
      els.searchInput.select();
    } else if (e.key === "g" || e.key === "G") {
      setView("grid");
    } else if (e.key === "c" || e.key === "C") {
      setView("cards");
    } else if (e.key === "l" || e.key === "L") {
      setView("list");
    } else if (e.key === "r" || e.key === "R") {
      if (els.runDrawer.hidden) openRunDrawer();
      else closeRunDrawer();
    }
  });
}

async function init() {
  initTheme();
  initFiltersPanel();
  setupInstallFeature();
  bindEvents();

  try {
    data = await loadCompendiumData();
    els.datasetMeta.textContent = `Repentance+ · ${data.items.length.toLocaleString()} entries`;
    populateFilterOptions();
    syncFilterControlsUI();
    updateRunUI();
    renderResults();
  } catch (err) {
    console.error(err);
    els.resultsSummary.textContent = "Failed to load item data.";
    els.itemsContainer.innerHTML = `
      <div class="empty-state">
        <p class="empty-title">Could not load <code>data/items.json</code></p>
        <p class="empty-sub">Serve this folder over HTTP (e.g. <code>python -m http.server 8000</code>) and run <code>python scripts/sync_data.py</code> if the data file is missing.</p>
      </div>
    `;
  }
}

init();
