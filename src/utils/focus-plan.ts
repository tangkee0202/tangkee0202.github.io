import type { FocusState } from "./focus";

export type FocusPlanDetails = {
  created?: number;
  dueTime?: string;
  priority?: string;
  categories?: string[];
  recurrence?: string;
  color?: string;
  subtasks?: { text: string; done: boolean }[];
};

function text(value: unknown, limit: number) {
  return typeof value === "string" && value.trim() ? value.slice(0, limit) : undefined;
}

export function focusPlanDetails(value: unknown): FocusPlanDetails {
  const plan = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const created = Number.isSafeInteger(plan.created) && Number(plan.created) > 0
    ? Number(plan.created) : undefined;
  const dueTime = typeof plan.dueTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(plan.dueTime)
    ? plan.dueTime : undefined;
  const color = typeof plan.color === "string" && /^#[a-f0-9]{6}$/i.test(plan.color) ? plan.color : undefined;
  const categories = Array.isArray(plan.categories)
    ? plan.categories.map(item => text(item, 80)).filter((item): item is string => item !== undefined)
    : undefined;
  const subtasks = Array.isArray(plan.subtasks)
    ? plan.subtasks.flatMap(item => {
        const label = item && text(item.text, 500);
        return label ? [{ text: label, done: item.done === true }] : [];
      })
    : undefined;
  return {
    created, dueTime, color, categories, subtasks,
    priority: text(plan.priority, 40),
    recurrence: text(plan.recurrence, 80),
  };
}

type StoredFluxTask = {
  blogTaskId?: string;
  done?: boolean;
  completedAt?: number;
  dueDate?: string;
};

export function legacyTaskPlan(task: StoredFluxTask) {
  return focusPlanDetails({ ...task, dueTime: typeof task.dueDate === "string" ? task.dueDate.slice(11, 16) : undefined });
}

export function restoreFluxDetails(state: FocusState, boards: { todos?: StoredFluxTask[] }[]) {
  const existing = new Map(boards.flatMap(board =>
    (Array.isArray(board?.todos) ? board.todos.filter(Boolean) : []).map(task => [task.blogTaskId, task] as const)
  ));
  let changed = false;
  for (const task of state.tasks) {
    const saved = existing.get(task.id);
    if (!saved) continue;
    if (!task.plan) {
      task.plan = legacyTaskPlan(saved);
      changed = true;
    }
    if (task.done && saved.done && !task.completedAt && saved.completedAt &&
        Number.isSafeInteger(saved.completedAt) && saved.completedAt > 0 && saved.completedAt <= Date.now()) {
      task.completedAt = saved.completedAt;
      changed = true;
    }
  }
  return changed;
}

export async function readFluxPlans() {
  let fallback: string | null = null;
  try { fallback = localStorage.getItem("tangkee:flux:boards"); } catch {}
  const raw = await new Promise<string | null>(resolve => {
    if (!("indexedDB" in window)) { resolve(fallback); return; }
    try {
      const request = indexedDB.open("tangkee-flux-db", 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv", { keyPath: "key" });
      };
      request.onerror = request.onblocked = () => resolve(fallback);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("kv")) { db.close(); resolve(fallback); return; }
        const getBoards = db.transaction("kv", "readonly").objectStore("kv").get("boards");
        getBoards.onsuccess = () => { db.close(); resolve(getBoards.result?.value ?? fallback); };
        getBoards.onerror = () => { db.close(); resolve(fallback); };
      };
    } catch { resolve(fallback); }
  });
  try {
    const boards: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(boards) ? boards : [];
  } catch { return []; }
}
