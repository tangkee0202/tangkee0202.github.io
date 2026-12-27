import { pruneFocusData } from "./focus-retention";
import { restoreFocusState, storageKey } from "./focus";

export function openFocusStore() {
  let storage: Storage | undefined;
  let saved: string | null = null;

  try {
    storage = window.localStorage;
    saved = storage.getItem(storageKey);
  } catch {
    storage = undefined;
  }

  let state = restoreFocusState(saved);

  function save() {
    if (!storage) return false;
    try {
      pruneFocusData(state);
      const next = JSON.stringify(state);
      storage.setItem(storageKey, next);
      saved = next;
      window.dispatchEvent(new Event("focus-data-saved"));
      return true;
    } catch {
      storage = undefined;
      return false;
    }
  }

  if (pruneFocusData(state)) save();

  return {
    get state() {
      return state;
    },
    get persistent() {
      return storage !== undefined;
    },
    refresh() {
      if (!storage) return false;
      try {
        const newest = storage.getItem(storageKey);
        const changed = newest !== saved;
        if (changed) {
          saved = newest;
          state = restoreFocusState(newest);
        }
        const pruned = pruneFocusData(state);
        if (pruned) save();
        return changed || pruned;
      } catch {
        storage = undefined;
        return false;
      }
    },
    save,
  };
}
