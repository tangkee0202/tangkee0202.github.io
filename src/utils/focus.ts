import { focusPlanDetails, type FocusPlanDetails } from "./focus-plan";
import type { TodoistTaskLink } from "./todoist-task";
import { COLOR_THEMES, DEFAULT_SETTINGS } from "@/vendor/aspeling-pomodoro/constants.js";

export const focusModes = ["focus", "shortBreak", "longBreak"] as const;
export type FocusMode = (typeof focusModes)[number];

export const modeLabels: Record<FocusMode, string> = {
  focus: "专注",
  shortBreak: "短休息",
  longBreak: "长休息",
};

export const defaultDurations = { focus: 25, shortBreak: 5, longBreak: 15 };
export const storageKey = "tangkee:focus:v1";
const timerRunPrefix = "timer-";
export const alarmTones = ["soft", "bell", "pulse"] as const;
export const ambientSounds = ["none", "rain", "brown"] as const;

export type FocusTimerOptions = {
  color: string;
  breakColors: Record<Exclude<FocusMode, "focus">, string>;
  longBreakAfter: number;
  dailyGoal: number;
  autostartBreaks: boolean;
  autostartFocus: boolean;
  notifications: boolean;
  autoCheckTasks: boolean;
  completedToBottom: boolean;
  alarmTone: (typeof alarmTones)[number];
  alarmVolume: number;
  alarmRepeats: number;
  ambient: (typeof ambientSounds)[number];
  ambientVolume: number;
  hourFormat: "12" | "24";
  darkWhenRunning: boolean;
  reminderMode: "last" | "every";
  reminderMinutes: number;
  weekStartsOn: 0 | 1;
  webhookUrl: string;
};

export const defaultTimerOptions: FocusTimerOptions = {
  color: COLOR_THEMES[9],
  breakColors: { shortBreak: COLOR_THEMES[9], longBreak: COLOR_THEMES[9] },
  longBreakAfter: DEFAULT_SETTINGS.pomodorosUntilLongBreak,
  dailyGoal: DEFAULT_SETTINGS.dailyGoal,
  autostartBreaks: DEFAULT_SETTINGS.autostartBreaks,
  autostartFocus: DEFAULT_SETTINGS.autostartPomodoros,
  notifications: DEFAULT_SETTINGS.showNotification,
  autoCheckTasks: false,
  completedToBottom: false,
  alarmTone: "soft",
  alarmVolume: 50,
  alarmRepeats: 1,
  ambient: "none",
  ambientVolume: 30,
  hourFormat: "24",
  darkWhenRunning: false,
  reminderMode: "last",
  reminderMinutes: 0,
  weekStartsOn: 1,
  webhookUrl: "",
};

export type FocusTask = {
  id: string;
  name: string;
  estimate: number | null;
  sessions: number;
  done: boolean;
  completedAt?: number;
  plan?: FocusPlanDetails;
  projectId?: string;
  dueDate?: string;
  notes?: string;
  todoist?: TodoistTaskLink;
};

export type FocusProject = { id: string; name: string; color?: string };

type FocusTimer = {
  mode: FocusMode;
  status: "ready" | "running" | "paused";
  durationMs: number;
  remainingMs: number;
  endsAt: number;
  taskId: string | null;
  taskName: string | null;
  runId: string | null;
  startedAt: number | null;
  projectId: string | null;
  projectName: string | null;
};

export type FocusSession = {
  id: string;
  startedAt: number | null;
  completedAt: number;
  durationMs: number;
  taskId: string | null;
  taskName: string | null;
  projectId: string | null;
  projectName: string | null;
};

export type FocusState = {
  durations: Record<FocusMode, number>;
  sound: boolean;
  timerOptions: FocusTimerOptions;
  tasks: FocusTask[];
  projects: FocusProject[];
  selectedTaskId: string | null;
  completedSessions: number;
  timerRounds: number;
  cloudBinding?: string;
  history: FocusSession[];
  visits: string[];
  timer: FocusTimer;
};

export function prepareTimer(
  state: FocusState,
  mode: FocusMode = state.timer.mode
) {
  const durationMs = state.durations[mode] * 60_000;
  state.timer = {
    mode,
    status: "ready",
    durationMs,
    remainingMs: durationMs,
    endsAt: 0,
    taskId: null,
    taskName: null,
    runId: null,
    startedAt: null,
    projectId: null,
    projectName: null,
  };
}

export function createFocusState(): FocusState {
  return {
    durations: { ...defaultDurations },
    sound: true,
    timerOptions: { ...defaultTimerOptions },
    tasks: [],
    projects: [],
    selectedTaskId: null,
    completedSessions: 0,
    timerRounds: 0,
    history: [],
    visits: [],
    timer: {
      mode: "focus",
      status: "ready",
      durationMs: defaultDurations.focus * 60_000,
      remainingMs: defaultDurations.focus * 60_000,
      endsAt: 0,
      taskId: null,
      taskName: null,
      runId: null,
      startedAt: null,
      projectId: null,
      projectName: null,
    },
  };
}

export function remainingTime(timer: FocusTimer, now = Date.now()) {
  return timer.status === "running"
    ? Math.max(0, Math.min(timer.durationMs, timer.endsAt - now))
    : timer.remainingMs;
}

export function currentFocusTaskId(state: FocusState) {
  return state.timer.mode === "focus" && state.timer.status !== "ready"
    ? state.timer.taskId : state.selectedTaskId;
}

function captureTimerTask(state: FocusState, task: FocusTask | null) {
  const project = state.projects.find(item => item.id === task?.projectId);
  state.timer.taskId = task?.id ?? null;
  state.timer.taskName = task?.name ?? null;
  state.timer.projectId = project?.id ?? null;
  state.timer.projectName = project?.name ?? null;
}

export function selectFocusTask(state: FocusState, task: FocusTask | null) {
  state.selectedTaskId = task?.id ?? null;
  if (state.timer.mode === "focus" && state.timer.status !== "ready") {
    captureTimerTask(state, task);
  }
}

export function toggleTimer(state: FocusState, now = Date.now()) {
  const { timer } = state;
  if (timer.status === "running") {
    timer.remainingMs = remainingTime(timer, now);
    timer.status = "paused";
    timer.endsAt = 0;
    return;
  }

  timer.runId ??= timerRunPrefix + crypto.randomUUID();
  if (timer.status === "ready") {
    timer.startedAt = now;
    if (timer.mode === "focus") {
      const task = state.tasks.find(item => item.id === state.selectedTaskId && !item.done);
      captureTimerTask(state, task ?? null);
    }
  }
  timer.endsAt = now + timer.remainingMs;
  timer.status = "running";
}

export function setFocusTaskDone(state: FocusState, task: FocusTask, done: boolean, now = Date.now()) {
  if (done && !task.done) task.completedAt = now;
  if (!done) delete task.completedAt;
  task.done = done;
  if (done && state.selectedTaskId === task.id) state.selectedTaskId = null;
}

export function finishElapsedTimer(state: FocusState, now = Date.now()) {
  const { timer } = state;
  if (timer.status !== "running" || now < timer.endsAt) return null;

  if (timer.mode === "focus") {
    const task = state.tasks.find(task => task.id === timer.taskId);
    const taskId = task?.id ?? null;
    const dayStart = new Date(timer.endsAt).setHours(0, 0, 0, 0);
    // Older task-linked records already identify timer rounds. New timer IDs
    // also distinguish unassigned rounds from manually entered report records.
    const previousRounds = state.history.filter(record =>
      record.taskId === taskId &&
      record.completedAt >= dayStart && record.completedAt <= timer.endsAt &&
      (taskId !== null || record.id.startsWith(timerRunPrefix))
    ).length;
    if (task) {
      task.sessions += 1;
      if (state.timerOptions.autoCheckTasks && !task.todoist && task.estimate !== null &&
          task.sessions >= task.estimate) {
        setFocusTaskDone(state, task, true, timer.endsAt);
      }
    }
    state.completedSessions += 1;
    state.timerRounds += 1;
    state.history.push({
      id: timer.runId ?? timerRunPrefix + crypto.randomUUID(),
      startedAt: timer.startedAt,
      completedAt: timer.endsAt,
      durationMs: timer.durationMs,
      taskId,
      taskName: timer.taskName ?? task?.name ?? null,
      projectId: timer.projectId,
      projectName: timer.projectName,
    });
    const next =
      (previousRounds + 1) % state.timerOptions.longBreakAfter === 0
        ? "longBreak"
        : "shortBreak";
    prepareTimer(state, next);
  } else {
    prepareTimer(state, "focus");
  }

  return timer.mode;
}

function isCount(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
  );
}

function isTimerOptionCount(value: unknown, max: number): value is number {
  return isCount(value, 1, max);
}

export function normalizeWebhookUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2048) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash
      ? url.href : "";
  } catch {
    return "";
  }
}

export function validFocusProjectColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

const maxDate = 8_640_000_000_000_000;

function storedText(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}

export function restoreFocusState(saved: string | null): FocusState {
  if (!saved) return createFocusState();

  try {
    const state = JSON.parse(saved) as FocusState;
    const { durations, timer, tasks } = state;
    if (
      !focusModes.every(mode => isCount(durations[mode], 1, 180)) ||
      typeof state.sound !== "boolean" ||
      !Array.isArray(tasks) ||
      !tasks.every(
        task =>
          typeof task?.id === "string" &&
          typeof task.name === "string" &&
          (task.estimate === null || isCount(task.estimate, 1, 99)) &&
          isCount(task.sessions) &&
          typeof task.done === "boolean"
      ) ||
      !isCount(state.completedSessions) ||
      !focusModes.includes(timer.mode) ||
      !["ready", "running", "paused"].includes(timer.status) ||
      !isCount(timer.durationMs, 60_000, 180 * 60_000) ||
      !isCount(timer.remainingMs, 1, timer.durationMs) ||
      !isCount(timer.endsAt, timer.status === "running" ? 1 : 0) ||
      (timer.taskId !== null && typeof timer.taskId !== "string")
    ) {
      return createFocusState();
    }

    const options = state.timerOptions;
    const color = options && COLOR_THEMES.includes(options.color) ? options.color : defaultTimerOptions.color;
    const shortBreakColor = options?.breakColors?.shortBreak;
    const longBreakColor = options?.breakColors?.longBreak;
    state.timerOptions = {
      color,
      breakColors: {
        shortBreak: shortBreakColor && COLOR_THEMES.includes(shortBreakColor) ? shortBreakColor : color,
        longBreak: longBreakColor && COLOR_THEMES.includes(longBreakColor) ? longBreakColor : color,
      },
      longBreakAfter: isTimerOptionCount(options?.longBreakAfter, 12)
        ? options.longBreakAfter : defaultTimerOptions.longBreakAfter,
      dailyGoal: isTimerOptionCount(options?.dailyGoal, 30)
        ? options.dailyGoal : defaultTimerOptions.dailyGoal,
      autostartBreaks: options?.autostartBreaks === true,
      autostartFocus: options?.autostartFocus === true,
      notifications: options?.notifications === true,
      autoCheckTasks: options?.autoCheckTasks === true,
      completedToBottom: options?.completedToBottom === true,
      alarmTone: options && alarmTones.includes(options.alarmTone)
        ? options.alarmTone : defaultTimerOptions.alarmTone,
      alarmVolume: options && isCount(options.alarmVolume, 0, 100)
        ? options.alarmVolume : defaultTimerOptions.alarmVolume,
      alarmRepeats: isTimerOptionCount(options?.alarmRepeats, 5)
        ? options.alarmRepeats : defaultTimerOptions.alarmRepeats,
      ambient: options && ambientSounds.includes(options.ambient)
        ? options.ambient : defaultTimerOptions.ambient,
      ambientVolume: options && isCount(options.ambientVolume, 0, 100)
        ? options.ambientVolume : defaultTimerOptions.ambientVolume,
      hourFormat: options?.hourFormat === "12" ? "12" : "24",
      darkWhenRunning: options?.darkWhenRunning === true,
      reminderMode: options?.reminderMode === "every" ? "every" : "last",
      reminderMinutes: options && isCount(options.reminderMinutes, 0, 180)
        ? options.reminderMinutes : 0,
      weekStartsOn: options?.weekStartsOn === 0 ? 0 : 1,
      webhookUrl: normalizeWebhookUrl(options?.webhookUrl),
    };

    state.projects = Array.isArray(state.projects)
      ? state.projects.filter(project =>
          typeof project?.id === "string" && project.id &&
          typeof project.name === "string" && project.name.trim()
        )
      : [];
    for (const project of state.projects) {
      if (!validFocusProjectColor(project.color)) delete project.color;
    }
    const projectIds = new Set(state.projects.map(project => project.id));
    for (const task of tasks) {
      if (!task.projectId || !projectIds.has(task.projectId)) delete task.projectId;
      if (typeof task.dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(task.dueDate)) delete task.dueDate;
      if (typeof task.notes !== "string") delete task.notes;
      if (!task.done || !isCount(task.completedAt, 1, maxDate)) delete task.completedAt;
      if (task.plan && typeof task.plan === "object") task.plan = focusPlanDetails(task.plan);
      else delete task.plan;
      if (typeof task.todoist?.id !== "string" || typeof task.todoist.accountId !== "string" ||
          typeof task.todoist.recurring !== "boolean") delete task.todoist;
    }

    if (!tasks.some(task => task.id === state.selectedTaskId && !task.done)) {
      state.selectedTaskId = null;
    }

    if (typeof timer.taskName !== "string") timer.taskName = null;
    if (typeof timer.runId !== "string") {
      timer.runId = timer.status === "running" ? "legacy-" + timer.endsAt : null;
    }

    if (!isCount(timer.startedAt, 1, maxDate)) timer.startedAt = null;
    timer.projectId = storedText(timer.projectId);
    timer.projectName = storedText(timer.projectName);
    if (!isCount(state.timerRounds)) state.timerRounds = state.completedSessions;
    const seenIds = new Set<string>();
    state.history = Array.isArray(state.history)
      ? state.history.flatMap((session, index) => {
          if (!session || !isCount(session.completedAt, 1, maxDate) ||
              !isCount(session.durationMs, 60_000, maxDate)) return [];
          let id = storedText(session.id) ?? "legacy-" + session.completedAt + "-" + index;
          while (seenIds.has(id)) id += "-" + index;
          seenIds.add(id);
          return [{
            id,
            completedAt: session.completedAt,
            durationMs: session.durationMs,
            startedAt: session.startedAt !== null &&
              isCount(session.startedAt, 1, session.completedAt - session.durationMs + 999)
              ? session.startedAt : null,
            taskId: storedText(session.taskId),
            taskName: storedText(session.taskName),
            projectId: storedText(session.projectId),
            projectName: storedText(session.projectName),
          }];
        })
      : [];
    state.completedSessions = Math.max(state.completedSessions, state.history.length);

    state.visits = Array.isArray(state.visits)
      ? [...new Set(state.visits.filter(date => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)))]
      : [];

    return state;
  } catch {
    return createFocusState();
  }
}
