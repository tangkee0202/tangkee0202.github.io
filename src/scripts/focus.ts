import {
  currentFocusTaskId,
  finishElapsedTimer,
  focusModes,
  modeLabels,
  normalizeWebhookUrl,
  prepareTimer,
  remainingTime,
  selectFocusTask,
  storageKey,
  toggleTimer,
  type FocusMode,
  type FocusState,
  type FocusTask,
  type FocusTimerOptions,
} from "@/utils/focus";
import { formatFocusDuration, localDayKey } from "@/utils/focus-report";
import { COLOR_THEMES } from "@/vendor/aspeling-pomodoro/constants.js";
import { renderDots, updateDots } from "@/vendor/aspeling-pomodoro/dots.js";
import { openFocusStore } from "@/utils/focus-storage";
import {
  addFocusTask,
  compareFocusTaskDates,
  removeFocusTask,
  setFocusTaskDone,
} from "@/utils/focus-tasks";
import { connectFocusReport } from "./focus-report";
import { createFocusAudio } from "@/utils/focus-audio";
import { announceFocusCompletion, enableFocusNotifications, notifyFocus, runFocusEffect } from "@/utils/focus-alerts";
import { connectTodoistTasks } from "./todoist-tasks";
import { todoistAccount, updateTodoistCompletion } from "@/utils/todoist";
import { parseTodoistEstimate, type TodoistItem } from "@/utils/todoist-task";

function useDarkClockText(color: string) {
  const channels = [1, 3, 5].map(index => {
    const value = Number.parseInt(color.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  return luminance >= 0.19;
}

function connectWorkspace(root: HTMLElement) {
  const get = <T extends HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;

  const mini = new URLSearchParams(location.search).get("mini") === "1";
  root.toggleAttribute("data-mini", mini);
  const clock = get("[data-clock]");
  const focusStage = get("[data-focus-stage]");
  const clockStage = get("[data-clock-stage]");
  const fullscreen = get<HTMLButtonElement>("[data-timer-fullscreen]");
  const dailyDots = get("[data-daily-dots]");
  const dailySummary = get("[data-daily-summary]");
  const dailyDuration = get("[data-daily-duration]");
  const progress = get<HTMLProgressElement>("[data-progress]");
  const toggle = get<HTMLButtonElement>("[data-timer-toggle]");
  const reset = get<HTMLButtonElement>("[data-timer-reset]");
  const modeButtons = root.querySelectorAll<HTMLButtonElement>("[data-mode]");
  const currentTask = get("[data-current-task]");
  const total = get("[data-total]");
  const message = get("[data-timer-message]");
  const storageWarning = get("[data-storage-warning]");
  const taskList = get<HTMLUListElement>("[data-task-list]");
  const taskTemplate = get<HTMLTemplateElement>("[data-task-template]");
  const empty = get("[data-empty]");
  const taskForm = get<HTMLFormElement>("[data-task-form]");
  const taskName = get<HTMLInputElement>("[data-task-name]");
  const taskEstimate = get<HTMLInputElement>("[data-task-estimate]");
  const taskSubmit = get<HTMLButtonElement>("[data-task-submit]");
  const cancelEdit = get<HTMLButtonElement>("[data-cancel-edit]");
  const settings = get<HTMLDialogElement>("[data-settings]");
  const settingsOpen = get<HTMLButtonElement>("[data-settings-open]");
  const settingsForm = get<HTMLFormElement>("[data-settings-form]");
  const formField = <T extends HTMLInputElement | HTMLSelectElement>(name: string) =>
    get<T>('[name="' + name + '"]');
  const input = (name: string) => formField<HTMLInputElement>(name);
  const select = (name: string) => formField<HTMLSelectElement>(name);
  const sound = input("sound");
  const notifications = input("notifications");
  const ambientPreview = get<HTMLButtonElement>("[data-ambient-preview]");
  const soundStatus = get("[data-sound-status]");
  const todoistOpen = get<HTMLButtonElement>("[data-todoist-open]");
  const optionFields = [
    "longBreakAfter", "dailyGoal", "autostartBreaks", "autostartFocus",
    "notifications", "autoCheckTasks", "completedToBottom", "alarmTone",
    "alarmVolume", "alarmRepeats", "ambient", "ambientVolume",
    "hourFormat", "darkWhenRunning", "reminderMode", "reminderMinutes",
    "weekStartsOn", "webhookUrl",
  ] as const;
  const durationFields = {
    focus: get<HTMLInputElement>('[name="focus"]'),
    shortBreak: get<HTMLInputElement>('[name="shortBreak"]'),
    longBreak: get<HTMLInputElement>('[name="longBreak"]'),
  };

  const lifetime = new AbortController();
  const listenerOptions = { signal: lifetime.signal };
  const store = openFocusStore();
  let state = store.state;
  storageWarning.hidden = store.persistent;
  let editingTaskId: string | null = null;
  const audio = createFocusAudio();
  let previewAmbient = false;
  let checkedReminder = "";
  let themeMode: FocusMode = "focus";
  let themeColors: Record<FocusMode, string>;
  let settingsEdited = false;
  let settingsBaseline: Pick<FocusState, "durations" | "sound" | "timerOptions">;
  const pendingTodoist = new Set<string>();
  let dotLayout = "";
  let displayedDay = "";
  let countdownTitle: string | undefined;
  const baseTitle = root.dataset.focusTitle ?? document.title;
  const refreshReport = connectFocusReport(root, {
    getState: () => state,
    beforeOpen() {
      syncBeforeChange();
      rememberVisit();
    },
    update(change) {
      syncBeforeChange();
      if (!change(state)) return false;
      saveTaskChanges();
      return true;
    },
  }, listenerOptions);

  function save() {
    store.save();
    storageWarning.hidden = store.persistent;
  }

  function refreshSavedState() {
    const changed = store.refresh();
    state = store.state;
    storageWarning.hidden = store.persistent;
    return changed;
  }

  function rememberVisit() {
    const today = localDayKey(new Date());
    if (state.visits.includes(today)) return;
    refreshSavedState();
    if (state.visits.includes(today)) return;
    state.visits.push(today);
    save();
  }

  function renderDaily(now = new Date()) {
    const { dailyGoal, longBreakAfter } = state.timerOptions;
    const date = localDayKey(now);
    displayedDay = date;
    const records = state.history.filter(session => localDayKey(new Date(session.completedAt)) === date);
    const layout = dailyGoal + "/" + longBreakAfter;
    if (layout !== dotLayout) {
      renderDots(dailyDots, dailyGoal, longBreakAfter);
      dotLayout = layout;
    }
    updateDots(dailyDots, records.length);
    dailySummary.textContent = "今日 " + records.length + " / " + dailyGoal + " 轮";
    dailyDuration.textContent = "今日已专注 " + formatFocusDuration(
      records.reduce((total, session) => total + session.durationMs, 0)
    );
  }

  function renderClock(now = Date.now()) {
    const milliseconds = remainingTime(state.timer, now);
    const seconds = Math.ceil(milliseconds / 1000);
    const minutesLabel = String(Math.floor(seconds / 60)).padStart(2, "0");
    const secondsLabel = String(seconds % 60).padStart(2, "0");
    const timeLabel = minutesLabel + ":" + secondsLabel;
    if (clock.textContent !== timeLabel) clock.textContent = timeLabel;
    progress.value = 100 * (1 - milliseconds / state.timer.durationMs);
    if (state.timer.status === "running") {
      countdownTitle = timeLabel + " · " + modeLabels[state.timer.mode] + " | " + baseTitle;
      if (document.title !== countdownTitle) document.title = countdownTitle;
    } else if (countdownTitle && document.title === countdownTitle) {
      document.title = baseTitle;
      countdownTitle = undefined;
    }
  }

  function renderTimer() {
    const { timer } = state;
    for (const button of modeButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.mode === timer.mode));
    }

    const selectedId = currentFocusTaskId(state);
    const task = state.tasks.find(item => item.id === selectedId);
    currentTask.textContent = task
      ? (timer.mode === "focus" && timer.status !== "ready" ? "本轮任务 · " : "专注任务 · ") + task.name
      : "尚未关联任务";
    total.textContent = "累计完成 " + state.completedSessions + " 轮";
    clockStage.toggleAttribute("data-running-dark", timer.status === "running" && state.timerOptions.darkWhenRunning);
    renderAmbient();
    const color = timer.mode === "focus" ? state.timerOptions.color : state.timerOptions.breakColors[timer.mode];
    focusStage.style.setProperty("--clock-accent", color);
    focusStage.toggleAttribute("data-light-color", useDarkClockText(color));
    renderDaily();
    toggle.textContent = { ready: "开始", running: "暂停", paused: "继续" }[timer.status];
    reset.disabled = timer.status === "ready";
    renderClock();
    refreshReport();
  }

  function renderTasks() {
    const active = document.activeElement;
    const activeId = active?.closest<HTMLElement>("[data-task-id]")?.dataset.taskId;
    const activeAction = active instanceof HTMLElement ? active.dataset.taskAction : undefined;

    const projects = new Map(state.projects.map(project => [project.id, project.name]));
    const focusTaskId = currentFocusTaskId(state);
    const rows = [...state.tasks].sort((first, second) => {
      if (state.timerOptions.completedToBottom && first.done !== second.done) {
        return Number(first.done) - Number(second.done);
      }
      return compareFocusTaskDates(first, second);
    }).map(task => {
      const row = taskTemplate.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
      row.dataset.taskId = task.id;
      const checkbox = row.querySelector<HTMLInputElement>("input")!;
      checkbox.checked = task.done;
      checkbox.disabled = pendingTodoist.has(task.id);
      row.querySelector<HTMLElement>("[data-task-source]")!.hidden = !task.todoist;
      checkbox.setAttribute("aria-label", "完成任务 " + task.name);
      row.querySelector("[data-task-title]")!.textContent = task.name;
      row.querySelector("[data-task-count]")!.textContent =
        task.estimate === null
          ? "已完成 " + task.sessions + " 轮"
          : task.sessions + " / " + task.estimate + " 轮";

      const plan = row.querySelector<HTMLElement>("[data-task-plan]")!;
      const project = task.projectId ? projects.get(task.projectId) : undefined;
      plan.textContent = [project, task.dueDate ? "截止 " + task.dueDate : ""].filter(Boolean).join(" · ");
      plan.hidden = !plan.textContent;
      const select = row.querySelector<HTMLButtonElement>('[data-task-action="select"]')!;
      const selected = focusTaskId === task.id;
      select.setAttribute("aria-pressed", String(selected));
      select.disabled = task.done;
      const activeRound = state.timer.mode === "focus" && state.timer.status !== "ready";
      select.textContent = selected ? (activeRound ? "本轮任务" : "已选") : "专注此项";
      row.toggleAttribute("data-selected", selected);
      row.toggleAttribute("data-completed", task.done);
      row.querySelector('[data-task-action="edit"]')!.setAttribute("aria-label", "编辑 " + task.name);
      row.querySelector('[data-task-action="delete"]')!.setAttribute("aria-label", "删除 " + task.name);
      return row;
    });

    taskList.replaceChildren(...rows);
    empty.hidden = rows.length > 0;
    if (activeId && activeAction) {
      const row = rows.find(item => item.dataset.taskId === activeId);
      const control = row?.querySelector<HTMLElement>('[data-task-action="' + activeAction + '"]');
      (control ?? taskName).focus();
    }
  }

  function renderVolumeLabels() {
    for (const name of ["alarmVolume", "ambientVolume"]) {
      get('[data-volume="' + name + '"]').textContent = input(name).value + "%";
    }
  }

  function renderSettings() {
    settingsEdited = false;
    settingsBaseline = {
      durations: { ...state.durations },
      sound: state.sound,
      timerOptions: { ...state.timerOptions, breakColors: { ...state.timerOptions.breakColors } },
    };
    for (const mode of focusModes) durationFields[mode].value = String(state.durations[mode]);
    sound.checked = state.sound;
    for (const name of optionFields) {
      const field = formField(name);
      const value = state.timerOptions[name];
      if (field instanceof HTMLInputElement && field.type === "checkbox") field.checked = Boolean(value);
      else field.value = String(value);
    }
    if (!settings.open) themeMode = state.timer.mode;
    themeColors = { focus: state.timerOptions.color, ...state.timerOptions.breakColors };
    renderThemeColors();
    todoistOpen.textContent = todoistAccount() ? "导入 Todoist 任务" : "连接 Todoist";
    renderVolumeLabels();
  }

  function renderThemeColors() {
    for (const button of settings.querySelectorAll<HTMLButtonElement>("[data-theme-mode]")) {
      const mode = button.dataset.themeMode as FocusMode;
      button.setAttribute("aria-pressed", String(mode === themeMode));
      button.style.setProperty("--mode-color", themeColors[mode]);
    }
    for (const swatch of settings.querySelectorAll<HTMLInputElement>('input[name="color"]')) {
      swatch.checked = swatch.value === themeColors[themeMode];
    }
  }

  function readTimerOptions(): FocusTimerOptions {
    return {
      color: themeColors.focus,
      breakColors: { shortBreak: themeColors.shortBreak, longBreak: themeColors.longBreak },
      longBreakAfter: input("longBreakAfter").valueAsNumber,
      dailyGoal: input("dailyGoal").valueAsNumber,
      autostartBreaks: input("autostartBreaks").checked,
      autostartFocus: input("autostartFocus").checked,
      notifications: notifications.checked,
      autoCheckTasks: input("autoCheckTasks").checked,
      completedToBottom: input("completedToBottom").checked,
      alarmTone: select("alarmTone").value as FocusTimerOptions["alarmTone"],
      alarmVolume: input("alarmVolume").valueAsNumber,
      alarmRepeats: input("alarmRepeats").valueAsNumber,
      ambient: select("ambient").value as FocusTimerOptions["ambient"],
      ambientVolume: input("ambientVolume").valueAsNumber,
      hourFormat: select("hourFormat").value === "12" ? "12" : "24",
      darkWhenRunning: input("darkWhenRunning").checked,
      reminderMode: select("reminderMode").value === "every" ? "every" : "last",
      reminderMinutes: input("reminderMinutes").valueAsNumber,
      weekStartsOn: select("weekStartsOn").value === "0" ? 0 : 1,
      webhookUrl: normalizeWebhookUrl(input("webhookUrl").value.trim()),
    };
  }

  function renderAmbient() {
    const options = previewAmbient ? readTimerOptions() : state.timerOptions;
    const active = previewAmbient || (state.timer.status === "running" && state.timer.mode === "focus");
    audio.ambient(active ? options.ambient : "none", options.ambientVolume);
  }

  function stopAmbientPreview() {
    previewAmbient = false;
    ambientPreview.setAttribute("aria-pressed", "false");
    ambientPreview.textContent = "试听环境声";
    renderAmbient();
  }

  function playCompletion(deadline: number) {
    if (state.sound && audio.ready) {
      const options = state.timerOptions;
      runFocusEffect("alarm", String(deadline), () => audio.alarm(options));
    }
  }

  function checkReminder(now: number) {
    const { timer, timerOptions: options } = state;
    if (timer.status !== "running" || !options.reminderMinutes) return;
    const remaining = remainingTime(timer, now);
    const interval = options.reminderMinutes * 60_000;
    if (!remaining || interval >= timer.durationMs) return;
    const count = options.reminderMode === "last"
      ? Number(remaining <= interval)
      : Math.floor((timer.durationMs - remaining) / interval);
    if (!count) return;
    const key = [timer.runId, options.reminderMode, interval, count].join("/");
    if (checkedReminder === key) return;
    checkedReminder = key;
    const reminder = modeLabels[timer.mode] + "还剩 " + Math.ceil(remaining / 60_000) + " 分钟。";
    message.textContent = reminder;
    if (state.sound && audio.ready) {
      runFocusEffect("reminder-audio", key, () => audio.alarm(options, 1));
    }
    if (options.notifications) {
      runFocusEffect("reminder-notification", key, () => {
        void notifyFocus("计时提醒", reminder, "tangkee-focus-reminder");
      });
    }
  }

  function settleTimer(now = Date.now()) {
    if (state.timer.status !== "running" || now < state.timer.endsAt) return false;
    refreshSavedState();
    const { endsAt: deadline, durationMs } = state.timer;
    const finished = finishElapsedTimer(state, now);
    if (finished === null) return false;

    const options = state.timerOptions;
    const autoStart = state.timer.mode === "focus" ? options.autostartFocus : options.autostartBreaks;
    const startNow = autoStart && !document.hidden && now - deadline <= 3000;
    if (startNow) {
      toggleTimer(state, now);
      void enterFullscreen(false);
    }

    save();
    const next = modeLabels[state.timer.mode];
    message.textContent = modeLabels[finished] + "结束。" + (startNow ? "已开始" + next : "下一轮：" + next) + "。";
    playCompletion(deadline);
    announceFocusCompletion(options, finished, state.timer.mode, deadline, durationMs, () => {
      message.textContent = modeLabels[finished] + "结束。发送 Webhook 失败，请检查地址和跨域配置。";
    });
    return true;
  }

  function updateTimer() {
    if (displayedDay !== localDayKey(new Date())) {
      if (refreshSavedState()) renderTasks();
      renderDaily();
      refreshReport();
    }
    const now = Date.now();
    if (settleTimer(now)) {
      renderTasks();
      renderTimer();
    } else {
      renderClock(now);
      checkReminder(now);
    }
  }

  function syncBeforeChange() {
    const changed = refreshSavedState();
    if (settleTimer() || changed) {
      renderTasks();
      renderTimer();
    }
  }

  function clearEdit() {
    editingTaskId = null;
    taskForm.reset();
    taskSubmit.textContent = "添加任务";
    cancelEdit.hidden = true;
  }

  function findTask(control: HTMLElement): FocusTask | undefined {
    const id = control.closest<HTMLElement>("[data-task-id]")?.dataset.taskId;
    return state.tasks.find(task => task.id === id);
  }

  function renderFullscreen() {
    const expanded = focusStage.hasAttribute("data-expanded");
    const active = document.fullscreenElement === focusStage || expanded;
    root.toggleAttribute("data-focus-overlay", expanded);
    focusStage.toggleAttribute("data-immersive", active);
    fullscreen.setAttribute("aria-pressed", String(active));
    fullscreen.textContent = active ? "退出全屏" : "全屏";
  }

  async function enterFullscreen(fromGesture: boolean) {
    if (mini || document.fullscreenElement === focusStage || focusStage.hasAttribute("data-expanded")) return;
    if (fromGesture && document.fullscreenEnabled) {
      try {
        await focusStage.requestFullscreen();
        renderFullscreen();
        return;
      } catch {
        // Use the same full-window layout where native fullscreen is unavailable.
      }
    }
    if (!root.isConnected) return;
    focusStage.setAttribute("data-expanded", "");
    renderFullscreen();
    if (!focusStage.contains(document.activeElement)) toggle.focus({ preventScroll: true });
  }

  async function toggleFullscreen() {
    if (document.fullscreenElement === focusStage) {
      await document.exitFullscreen();
    } else if (focusStage.hasAttribute("data-expanded")) {
      focusStage.removeAttribute("data-expanded");
    } else {
      await enterFullscreen(true);
    }
    renderFullscreen();
  }

  document.addEventListener("fullscreenchange", renderFullscreen, listenerOptions);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && focusStage.hasAttribute("data-expanded") && !settings.open) {
      event.preventDefault();
      focusStage.removeAttribute("data-expanded");
      renderFullscreen();
      return;
    }
    if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
        root.querySelector("dialog[open]") ||
        (event.target instanceof HTMLElement &&
          event.target.closest("button, a, input, textarea, select, summary, [contenteditable]"))) return;
    if (event.code === "Space") {
      event.preventDefault();
      toggle.click();
    } else if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      fullscreen.click();
    }
  }, listenerOptions);

  root.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>("button");
    if (!button || button.matches("[data-report-open], [data-settings-open]") ||
        button.closest("[data-focus-report], [data-settings], [data-todoist-dialog]")) return;
    syncBeforeChange();

    if (button.hasAttribute("data-timer-fullscreen")) {
      void toggleFullscreen().catch(() => {
        message.textContent = "当前浏览器无法切换全屏。";
      });
      return;
    }

    if (button.hasAttribute("data-timer-toggle")) {
      void audio.unlock().then(renderAmbient);
      toggleTimer(state);
      if (state.timer.status === "running") void enterFullscreen(true);
      message.textContent = state.timer.status === "paused" ? "计时已暂停。" : "";
    } else if (button.hasAttribute("data-timer-reset")) {
      prepareTimer(state);
      message.textContent = "计时已重置。";
    } else if (button.hasAttribute("data-timer-skip")) {
      prepareTimer(state, state.timer.mode === "focus" ? "shortBreak" : "focus");
      message.textContent = "已跳过本轮。下一轮：" + modeLabels[state.timer.mode] + "。";
    } else if (button.dataset.mode && button.dataset.mode !== state.timer.mode) {
      prepareTimer(state, button.dataset.mode as FocusMode);
      message.textContent = "";
    } else if (button.hasAttribute("data-cancel-edit")) {
      clearEdit();
      taskName.focus();
      return;
    } else {
      const task = findTask(button);
      if (!task) return;
      switch (button.dataset.taskAction) {
        case "select":
          selectFocusTask(state, currentFocusTaskId(state) === task.id ? null : task);
          break;
        case "edit":
          editingTaskId = task.id;
          taskName.value = task.name;
          taskEstimate.value = task.estimate === null ? "" : String(task.estimate);
          taskSubmit.textContent = "保存任务";
          cancelEdit.hidden = false;
          taskName.focus();
          return;
        case "delete":
          removeFocusTask(state, task.id);
          if (editingTaskId === task.id) clearEdit();
          break;
        default:
          return;
      }
    }

    save();
    renderTasks();
    renderTimer();
  }, listenerOptions);

  function saveTaskChanges() {
    save();
    renderTasks();
    renderTimer();
  }

  function addTodoistTasks(accountId: string, items: TodoistItem[]) {
    syncBeforeChange();
    const linked = new Set(state.tasks.filter(task => task.todoist?.accountId === accountId)
      .map(task => task.todoist!.id));
    let count = 0;
    for (const item of items) {
      if (linked.has(item.id) || item.deleted || item.done || !item.title) continue;
      const task = addFocusTask(state, {
        ...parseTodoistEstimate(item.title),
        dueDate: item.dueDate ?? undefined,
        notes: item.notes,
      });
      task.todoist = { id: item.id, accountId, recurring: item.recurring };
      linked.add(item.id);
      count += 1;
    }
    if (count) saveTaskChanges();
    return count;
  }

  function applyTodoistChanges(accountId: string, items: TodoistItem[]) {
    if (!items.length) return;
    syncBeforeChange();
    const updates = new Map(items.map(item => [item.id, item]));
    let changed = false;
    for (const task of state.tasks) {
      const link = task.todoist;
      if (!link || link.accountId !== accountId) continue;
      const item = updates.get(link.id);
      if (!item) continue;
      if (item.deleted) {
        delete task.todoist;
        changed = true;
        continue;
      }
      if (task.done !== item.done) {
        setFocusTaskDone(state, task, item.done);
        changed = true;
      }
      const dueDate = item.dueDate ?? undefined;
      if (item.title && (task.dueDate !== dueDate || task.notes !== item.notes ||
          link.recurring !== item.recurring)) {
        task.dueDate = dueDate;
        task.notes = item.notes;
        link.recurring = item.recurring;
        changed = true;
      }
    }
    if (changed) saveTaskChanges();
  }

  async function toggleTodoistTask(task: FocusTask, done: boolean) {
    const link = task.todoist!;
    pendingTodoist.add(task.id);
    renderTasks();
    try {
      const result = await updateTodoistCompletion(link, done);
      syncBeforeChange();
      const current = state.tasks.find(item => item.id === task.id);
      if (current?.todoist?.id === link.id && current.todoist.accountId === link.accountId) {
        setFocusTaskDone(state, current, result.done);
        if (result.next) current.dueDate = result.next.dueDate ?? undefined;
        saveTaskChanges();
      }
      todoist.showStatus(result.recurring ? "Todoist 已处理本次重复任务。" : "完成状态已同步到 Todoist。");
    } catch (error) {
      todoist.showStatus(error instanceof Error ? error.message : "暂时无法同步到 Todoist。");
    } finally {
      pendingTodoist.delete(task.id);
      renderTasks();
      void todoist.refresh();
    }
  }

  taskList.addEventListener("change", event => {
    if (!(event.target instanceof HTMLInputElement)) return;
    const done = event.target.checked;
    syncBeforeChange();
    const task = findTask(event.target);
    if (!task) return;
    if (task.todoist) {
      if (!pendingTodoist.has(task.id)) void toggleTodoistTask(task, done);
      return;
    }
    setFocusTaskDone(state, task, done);
    saveTaskChanges();
  }, listenerOptions);

  taskForm.addEventListener("submit", event => {
    event.preventDefault();
    const name = taskName.value.trim();
    if (!name) {
      taskName.focus();
      return;
    }
    syncBeforeChange();
    const estimate = Number.isNaN(taskEstimate.valueAsNumber) ? null : taskEstimate.valueAsNumber;
    if (editingTaskId) {
      const task = state.tasks.find(item => item.id === editingTaskId);
      if (task) Object.assign(task, { name, estimate });
    } else {
      addFocusTask(state, { name, estimate });
    }
    save();
    clearEdit();
    renderTasks();
    renderTimer();
    taskName.focus();
  }, listenerOptions);

  get("[data-mini-open]").addEventListener("click", () => {
    const url = new URL(location.href);
    url.searchParams.set("mini", "1");
    const popup = window.open(url.href, "tangkee-focus-mini", "popup,width=430,height=420");
    if (popup) popup.focus();
    else get("[data-mini-open]").textContent = "弹窗被浏览器拦截";
  }, listenerOptions);

  get("[data-alarm-preview]").addEventListener("click", async () => {
    const options = readTimerOptions();
    soundStatus.textContent = "";
    if (!options.alarmVolume) soundStatus.textContent = "请调高提示音音量。";
    else if (await audio.unlock()) audio.alarm(options, options.alarmRepeats);
    else soundStatus.textContent = "浏览器暂时无法播放提示音。";
  }, listenerOptions);

  ambientPreview.addEventListener("click", async () => {
    soundStatus.textContent = "";
    if (previewAmbient) {
      stopAmbientPreview();
      return;
    }
    if (select("ambient").value === "none" || !input("ambientVolume").valueAsNumber) {
      soundStatus.textContent = "请选择环境声并调高音量。";
      return;
    }
    if (!await audio.unlock() || !settings.open) return;
    previewAmbient = true;
    ambientPreview.setAttribute("aria-pressed", "true");
    ambientPreview.textContent = "停止试听";
    renderAmbient();
  }, listenerOptions);

  settingsForm.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-theme-mode]") : null;
    if (!button) return;
    themeMode = button.dataset.themeMode as FocusMode;
    renderThemeColors();
  }, listenerOptions);

  settingsForm.addEventListener("input", event => {
    settingsEdited = true;
    const target = event.target;
    if (target instanceof HTMLInputElement && target.name === "color" && COLOR_THEMES.includes(target.value)) {
      themeColors[themeMode] = target.value;
      renderThemeColors();
    }
    input("webhookUrl").setCustomValidity("");
    renderVolumeLabels();
    if (previewAmbient) renderAmbient();
  }, listenerOptions);

  settingsOpen.addEventListener("click", () => {
    syncBeforeChange();
    renderSettings();
    soundStatus.textContent = "";
    get("[data-mini-open]").textContent = "打开小窗";
    settings.showModal();
  }, listenerOptions);

  todoistOpen.addEventListener("click", () => settings.close(), listenerOptions);
  settings.addEventListener("close", stopAmbientPreview, listenerOptions);

  settingsForm.addEventListener("submit", async event => {
    event.preventDefault();
    const durations = Object.fromEntries(focusModes.map(mode => [mode, durationFields[mode].valueAsNumber]));
    const enableSound = sound.checked;
    const options = readTimerOptions();
    const baseline = settingsBaseline;
    if (input("webhookUrl").value.trim() && !options.webhookUrl) {
      input("webhookUrl").setCustomValidity("请输入有效的 HTTPS 地址。");
      input("webhookUrl").reportValidity();
      return;
    }
    const wantsNotifications = options.notifications;
    const notificationChanged = wantsNotifications !== baseline.timerOptions.notifications;
    if (notificationChanged) options.notifications = wantsNotifications && await enableFocusNotifications();
    if (lifetime.signal.aborted) return;

    syncBeforeChange();
    for (const mode of focusModes) {
      if (durations[mode] !== baseline.durations[mode]) state.durations[mode] = durations[mode];
    }
    if (enableSound !== baseline.sound) state.sound = enableSound;
    const changedOptions = Object.fromEntries(
      [...optionFields, "color" as const].filter(key =>
        key === "notifications" ? notificationChanged : options[key] !== baseline.timerOptions[key]
      ).map(key => [key, options[key]])
    );
    state.timerOptions = { ...state.timerOptions, ...changedOptions };
    for (const mode of ["shortBreak", "longBreak"] as const) {
      if (options.breakColors[mode] !== baseline.timerOptions.breakColors[mode]) {
        state.timerOptions.breakColors[mode] = options.breakColors[mode];
      }
    }
    if (state.timer.status === "ready") prepareTimer(state);
    save();
    renderSettings();
    settings.close();
    settingsOpen.focus();
    message.textContent = notificationChanged && wantsNotifications && !options.notifications
      ? "设置已保存。请在浏览器中授权本设备通知。"
      : "设置已保存。";
    renderTasks();
    renderTimer();
  }, listenerOptions);

  window.addEventListener("storage", event => {
    if (event.key !== storageKey && event.key !== null) return;
    const previous = state.timer;
    refreshSavedState();
    if (previous.status === "running" && previous.endsAt <= Date.now() &&
        state.timer.runId !== previous.runId &&
        (previous.mode !== "focus" || state.history.some(record => record.completedAt === previous.endsAt))) {
      playCompletion(previous.endsAt);
    }
    settleTimer();
    renderTimer();
    renderTasks();
    if (!settings.open || !settingsEdited) renderSettings();
  }, listenerOptions);
  const returnToWorkspace = () => {
    updateTimer();
    if (document.visibilityState === "visible") {
      rememberVisit();
      refreshReport();
    }
  };
  window.addEventListener("focus-cloud-merged", () => {
    if (!refreshSavedState()) return;
    renderTasks();
    renderTimer();
    if (!settings.open || !settingsEdited) renderSettings();
  }, listenerOptions);
  document.addEventListener("visibilitychange", returnToWorkspace, listenerOptions);
  window.addEventListener("pageshow", returnToWorkspace, listenerOptions);

  const todoist = connectTodoistTasks(root, {
    getTasks: () => state.tasks,
    importTasks: addTodoistTasks,
    syncTasks: applyTodoistChanges,
    canSync: () => pendingTodoist.size === 0,
  }, listenerOptions);

  settleTimer();
  rememberVisit();
  renderTimer();
  renderTasks();
  renderSettings();
  const interval = window.setInterval(updateTimer, 250);

  return () => {
    lifetime.abort();
    window.clearInterval(interval);
    if (countdownTitle && document.title === countdownTitle) document.title = baseTitle;
    audio.close();
  };
}

class FocusWorkspace extends HTMLElement {
  private cleanup?: () => void;

  connectedCallback() {
    if (!this.cleanup) this.cleanup = connectWorkspace(this);
  }

  disconnectedCallback() {
    this.cleanup?.();
    this.cleanup = undefined;
  }
}

customElements.define("focus-workspace", FocusWorkspace);
