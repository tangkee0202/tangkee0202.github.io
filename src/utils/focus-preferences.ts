import {
  createFocusState, focusModes, prepareTimer, restoreFocusState, type FocusState,
} from "./focus";

type Preference = string | number | boolean;
export type Preferences = Record<string, Preference>;

const fluxPrefix = "tangkee:flux:";
const fluxChoices = {
  taskColors: ["1", "0"],
  sort: ["priority", "dueDate", "created", "manual"],
  exportReminder: ["1", "0"],
  exportReminderDays: ["14", "7", "30"],
};

export const focusPreferencesSaved = "focus-preferences-saved";
export const fluxPreferencesMerged = "flux-preferences-merged";

export function isFluxPreferenceStorage(key: string | null) {
  return key === null || Object.keys(fluxChoices).some(name => key === fluxPrefix + name);
}

function captureFocus(state: FocusState) {
  const { notifications, webhookUrl, breakColors, ...options } = state.timerOptions;
  return {
    ...options,
    sound: state.sound,
    focusMinutes: state.durations.focus,
    shortBreakMinutes: state.durations.shortBreak,
    longBreakMinutes: state.durations.longBreak,
    shortBreakColor: breakColors.shortBreak,
    longBreakColor: breakColors.longBreak,
  };
}

function captureFlux(storage: Storage) {
  return Object.fromEntries(Object.entries(fluxChoices).map(([name, choices]) => {
    const saved = storage.getItem(fluxPrefix + name);
    return [name, saved && choices.includes(saved) ? saved : choices[0]];
  }));
}

export function capturePreferences(state: FocusState, storage: Storage): Preferences {
  return {
    ...Object.fromEntries(Object.entries(captureFocus(state)).map(([key, value]) => ["focus." + key, value])),
    ...Object.fromEntries(Object.entries(captureFlux(storage)).map(([key, value]) => ["todo." + key, value])),
  };
}

export function changedPreferences(current: Preferences, baseline: Preferences): Preferences {
  return Object.fromEntries(Object.entries(current).filter(([key, value]) => value !== baseline[key]));
}

function minutes(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 180 ? value : fallback;
}

export function applyPreferences(state: FocusState, storage: Storage, preferences: Preferences) {
  const before = captureFocus(state);
  const {
    sound, focusMinutes, shortBreakMinutes, longBreakMinutes, shortBreakColor, longBreakColor, ...options
  } = {
    ...before,
    ...Object.fromEntries(Object.keys(before).filter(key => Object.hasOwn(preferences, "focus." + key))
      .map(key => [key, preferences["focus." + key]])),
  };
  const durations = {
    focus: minutes(focusMinutes, state.durations.focus),
    shortBreak: minutes(shortBreakMinutes, state.durations.shortBreak),
    longBreak: minutes(longBreakMinutes, state.durations.longBreak),
  };
  const normalized = restoreFocusState(JSON.stringify({
    ...createFocusState(),
    durations,
    sound: typeof sound === "boolean" ? sound : state.sound,
    timerOptions: {
      ...state.timerOptions,
      ...options,
      breakColors: { shortBreak: shortBreakColor, longBreak: longBreakColor },
    },
  }));
  const durationChanged = focusModes.some(mode => normalized.durations[mode] !== state.durations[mode]);
  state.durations = normalized.durations;
  state.sound = normalized.sound;
  state.timerOptions = normalized.timerOptions;
  if (durationChanged && state.timer.status === "ready") prepareTimer(state);
  const focusChanged = Object.keys(changedPreferences(captureFocus(state), before)).length > 0;

  let fluxChanged = false;
  const currentFlux = captureFlux(storage);
  for (const [key, choices] of Object.entries(fluxChoices)) {
    const value = preferences["todo." + key];
    if (typeof value !== "string" || !choices.includes(value)) continue;
    const storageName = fluxPrefix + key;
    if (storage.getItem(storageName) !== value) storage.setItem(storageName, value);
    fluxChanged ||= currentFlux[key] !== value;
  }
  return { focusChanged, fluxChanged };
}

export function readPreferences(value: unknown): Preferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, setting]) =>
    typeof setting === "number" || typeof setting === "string" || typeof setting === "boolean"
  ));
}
