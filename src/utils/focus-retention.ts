import type { FocusState } from "./focus";

export function focusRetentionCutoff(now = new Date()) {
  const cutoff = new Date(now);
  const day = cutoff.getUTCDate();
  cutoff.setUTCDate(1);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 3);
  const lastOfMonth = new Date(cutoff);
  lastOfMonth.setUTCMonth(lastOfMonth.getUTCMonth() + 1, 0);
  cutoff.setUTCDate(Math.min(day, lastOfMonth.getUTCDate()));
  return cutoff.getTime();
}

export function pruneFocusData(state: FocusState, cutoff = focusRetentionCutoff()) {
  const history = state.history.filter(record => record.completedAt >= cutoff);
  const tasks = state.tasks.filter(task => !task.done || !task.completedAt || task.completedAt >= cutoff);
  const removed = state.history.length - history.length;
  if (!removed && tasks.length === state.tasks.length) return false;
  state.completedSessions = Math.max(history.length, state.completedSessions - removed);
  state.history = history;
  state.tasks = tasks;
  if (state.selectedTaskId && !tasks.some(task => task.id === state.selectedTaskId && !task.done)) {
    state.selectedTaskId = null;
  }
  return true;
}
