import { currentFocusTaskId, selectFocusTask, type FocusState, type FocusTask } from "./focus";

type NewFocusTask = Pick<
  FocusTask,
  "name" | "estimate" | "notes" | "dueDate" | "projectId"
>;

export function addFocusTask(state: FocusState, details: NewFocusTask) {
  const task: FocusTask = {
    ...details,
    id: crypto.randomUUID(),
    sessions: 0,
    done: false,
  };
  state.tasks.push(task);
  if (!state.selectedTaskId) {
    if (currentFocusTaskId(state)) state.selectedTaskId = task.id;
    else selectFocusTask(state, task);
  }
  return task;
}

export { setFocusTaskDone } from "./focus";

export function removeFocusTask(state: FocusState, taskId: string) {
  state.tasks = state.tasks.filter(task => task.id !== taskId);
  if (state.selectedTaskId === taskId) state.selectedTaskId = null;
}

export function compareFocusTaskDates(first: FocusTask, second: FocusTask) {
  if (!first.dueDate) return second.dueDate ? 1 : 0;
  if (!second.dueDate) return -1;
  return first.dueDate.localeCompare(second.dueDate);
}

