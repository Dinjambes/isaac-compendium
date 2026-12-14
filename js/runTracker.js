/**
 * Manages the user's current Isaac run items (persisted in localStorage)
 * and computes live Transformation progress (e.g. Guppy 2/3, Conjoined 3/3).
 */

import { STORAGE_KEYS } from "./config.js";

export class RunTracker {
  constructor() {
    this.ids = new Set();
    this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.run);
      if (!raw) return;
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        this.ids = new Set(arr.filter((x) => typeof x === "string"));
      }
    } catch {
      this.ids = new Set();
    }
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEYS.run, JSON.stringify([...this.ids]));
    } catch {
      // Ignore storage quota errors
    }
  }

  has(id) {
    return this.ids.has(id);
  }

  toggle(id) {
    if (this.ids.has(id)) {
      this.ids.delete(id);
      this.save();
      return false;
    }
    this.ids.add(id);
    this.save();
    return true;
  }

  remove(id) {
    const existed = this.ids.delete(id);
    if (existed) this.save();
    return existed;
  }

  clear() {
    this.ids.clear();
    this.save();
  }

  get size() {
    return this.ids.size;
  }

  getItems(byId) {
    const out = [];
    for (const id of this.ids) {
      const it = byId.get(id);
      if (it) out.push(it);
    }
    return out;
  }

  /**
   * Compute live progress for every transformation based on collected items.
   */
  getTransformationProgress(transforms, byId) {
    const counts = new Array(transforms.length).fill(0);
    const matchedItems = transforms.map(() => []);

    for (const id of this.ids) {
      const item = byId.get(id);
      if (!item || !item.trIds.length) continue;
      for (const ti of item.trIds) {
        counts[ti] += 1;
        matchedItems[ti].push(item);
      }
    }

    return transforms
      .map((tr, i) => ({
        ...tr,
        have: counts[i],
        complete: counts[i] >= tr.need,
        matchedItems: matchedItems[i],
      }))
      .sort((a, b) => {
        if (b.complete !== a.complete) return b.complete ? 1 : -1;
        if (b.have !== a.have) return b.have - a.have;
        return a.name.localeCompare(b.name);
      });
  }
}
