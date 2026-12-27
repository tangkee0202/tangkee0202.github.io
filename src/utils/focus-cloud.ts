import type { FocusProject, FocusSession, FocusState, FocusTask } from "./focus";
import { pruneFocusData } from "./focus-retention";

export type SyncEntry =
  | { kind: "session"; id: string; payload: FocusSession | null }
  | { kind: "task"; id: string; payload: FocusTask | null }
  | { kind: "project"; id: string; payload: FocusProject | null };

export type CloudEntry = SyncEntry & { revision: number };
export type CloudChange = SyncEntry & { revision: number | null };
export type SyncReply = { cutoff: number; conflicts: number; entries: CloudEntry[] };

export function entryKey(entry: Pick<SyncEntry, "kind" | "id">) {
  return entry.kind + ":" + entry.id;
}

export function captureCloudEntries(state: FocusState) {
  const sessions: SyncEntry[] = state.history.map(item => ({ kind: "session", id: item.id, payload: item }));
  const tasks: SyncEntry[] = state.tasks.map(item => ({ kind: "task", id: item.id, payload: item }));
  const projects: SyncEntry[] = state.projects.map(item => ({ kind: "project", id: item.id, payload: item }));
  return new Map([...projects, ...tasks, ...sessions].map(entry => [entryKey(entry), entry]));
}

function sortedFields(_key: string, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(Object.keys(record).sort().map(key => [key, record[key]]));
}

function sameValue(a?: SyncEntry, b?: SyncEntry) {
  return JSON.stringify(a?.payload ?? null, sortedFields) === JSON.stringify(b?.payload ?? null, sortedFields);
}

export function cloudChanges(
  local: Map<string, SyncEntry>, baseline: CloudEntry[],
) {
  const saved = new Map(baseline.map(entry => [entryKey(entry), entry]));
  const changes: CloudChange[] = [];
  for (const [key, item] of local) {
    const cloud = saved.get(key);
    if (!sameValue(item, cloud)) changes.push({ ...item, revision: cloud?.revision ?? null });
  }
  for (const [key, item] of saved) {
    if (item.payload && !local.has(key)) changes.push({ ...item, payload: null });
  }
  return changes;
}

export function reconcileCloud(
  state: FocusState,
  sentSnapshot: Map<string, SyncEntry>,
  remainingChanges: CloudChange[],
  reply: SyncReply,
) {
  const latest = captureCloudEntries(state);
  const entries = new Map(reply.entries.filter(entry => entry.payload).map(entry => [entryKey(entry), entry as SyncEntry]));

  for (const change of remainingChanges) {
    const key = entryKey(change);
    if (change.payload) entries.set(key, change);
    else entries.delete(key);
  }
  for (const [key, item] of latest) {
    if (!sameValue(item, sentSnapshot.get(key))) entries.set(key, item);
  }
  for (const key of sentSnapshot.keys()) {
    if (!latest.has(key)) entries.delete(key);
  }

  const untimedRounds = Math.max(0, state.completedSessions - state.history.length);
  const sessions: FocusSession[] = [];
  const tasks: FocusTask[] = [];
  const projects: FocusProject[] = [];

  // Keep the local plan order and append entries first seen on another device.
  const order = new Set([...latest.keys(), ...entries.keys()]);
  for (const key of order) {
    const item = entries.get(key);
    if (!item?.payload) continue;
    switch (item.kind) {
      case "session": sessions.push(item.payload); break;
      case "task": tasks.push(item.payload); break;
      case "project": projects.push(item.payload); break;
    }
  }

  state.history = sessions;
  state.projects = projects;
  const projectIds = new Set(projects.map(item => item.id));
  const rounds = new Map<string, number>();
  for (const record of sessions) {
    if (record.taskId) rounds.set(record.taskId, (rounds.get(record.taskId) ?? 0) + 1);
  }
  state.tasks = tasks.map(item => ({
    ...item,
    projectId: item.projectId && projectIds.has(item.projectId) ? item.projectId : undefined,
    sessions: Math.max(item.sessions, rounds.get(item.id) ?? 0),
  }));
  state.completedSessions = untimedRounds + sessions.length;
  if (state.selectedTaskId && !state.tasks.some(item => item.id === state.selectedTaskId && !item.done)) {
    state.selectedTaskId = null;
  }
  pruneFocusData(state, reply.cutoff);
}
