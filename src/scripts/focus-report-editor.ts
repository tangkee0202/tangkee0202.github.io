import { validFocusProjectColor, type FocusSession, type FocusState } from "@/utils/focus";
import { focusMinutes, formatRecordedFocusDuration, localDayKey, reportProjectColor } from "@/utils/focus-report";
import { focusRetentionCutoff } from "@/utils/focus-retention";

export function localReportDateTime(timestamp: number) {
  const date = new Date(timestamp);
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map(part => String(part).padStart(2, "0")).join(":");
  return localDayKey(date) + "T" + time;
}

type ReportEditHooks = {
  getState: () => FocusState;
  update: (change: (state: FocusState) => boolean) => boolean;
  reveal: (record: FocusSession) => void;
  announce: (message: string) => void;
};

function filledDate(input: HTMLInputElement, previous?: number | null) {
  if (!input.value) return null;
  const local = input.value.length === 16 ? input.value + ":00" : input.value;
  if (previous && localReportDateTime(previous) === local) return previous;
  const timestamp = new Date(local).getTime();
  return Number.isFinite(timestamp) && localReportDateTime(timestamp) === local ? timestamp : NaN;
}

export function connectReportEditors(
  report: HTMLDialogElement,
  hooks: ReportEditHooks,
  options: AddEventListenerOptions
) {
  const find = <T extends HTMLElement>(selector: string) => report.querySelector<T>(selector)!;
  const recordEditor = find<HTMLDialogElement>("[data-report-record-editor]");
  const recordForm = find<HTMLFormElement>("[data-report-record-form]");
  const recordStart = recordForm.elements.namedItem("start") as HTMLInputElement;
  const recordEnd = recordForm.elements.namedItem("end") as HTMLInputElement;
  const recordMinutes = recordForm.elements.namedItem("duration") as HTMLInputElement;
  const recordTask = recordForm.elements.namedItem("task") as HTMLInputElement;
  const recordProject = recordForm.elements.namedItem("project") as HTMLSelectElement;
  const recordError = find("[data-report-record-error]");
  const projectEditor = find<HTMLDialogElement>("[data-report-project-editor]");
  const projectForm = find<HTMLFormElement>("[data-report-project-form]");
  const projectSelect = projectForm.elements.namedItem("project") as HTMLSelectElement;
  const projectName = projectForm.elements.namedItem("name") as HTMLInputElement;
  const projectColor = projectForm.elements.namedItem("color") as HTMLInputElement;
  const projectError = find("[data-report-project-error]");
  const deleteDialog = find<HTMLDialogElement>("[data-report-delete-dialog]");

  let editing: FocusSession | undefined;
  let deleting: FocusSession | undefined;

  function openRecord(end: number, record?: FocusSession) {
    editing = record;
    const state = hooks.getState();
    const startedAt = record ? record.startedAt : end - state.durations.focus * 60_000;
    recordStart.value = startedAt === null ? "" : localReportDateTime(startedAt);
    recordStart.required = !record || record.startedAt !== null;
    recordEnd.value = localReportDateTime(record?.completedAt ?? end);
    const fullInterval = record && startedAt !== null && record.durationMs === record.completedAt - startedAt;
    recordMinutes.value = record && !fullInterval ? String(focusMinutes(record.durationMs)) : "";
    recordMinutes.required = record?.startedAt === null;
    recordTask.value = record?.taskName ?? "";
    const projects = state.projects.map(project => new Option(project.name, project.id));
    if (record?.projectId && !state.projects.some(project => project.id === record.projectId)) {
      projects.push(new Option(record.projectName ?? "已归档项目", record.projectId));
    }
    recordProject.replaceChildren(new Option("无项目", ""), ...projects);
    recordProject.value = record?.projectId ?? "";
    find("[data-report-record-heading]").textContent = record ? "编辑专注记录" : "补录专注";
    find("[data-report-record-notice]").textContent = record?.startedAt === null
      ? "这条旧记录没有开始时间，可以保留空白。"
      : "留空时按起止时间计算。中途暂停过时可填写实际专注分钟数，支持小数。";
    recordError.textContent = "";
    recordEditor.showModal();
  }

  recordForm.addEventListener("submit", event => {
    event.preventDefault();
    const startedAt = filledDate(recordStart, editing?.startedAt);
    const completedAt = filledDate(recordEnd, editing?.completedAt);
    const now = new Date();
    if (!completedAt || completedAt < 1 || completedAt > now.getTime()) {
      recordError.textContent = "请选择已过去的结束时间。";
      return;
    }
    if (completedAt < focusRetentionCutoff(now)) {
      recordError.textContent = "只能保存最近三个月的专注记录，请修改结束时间。";
      return;
    }
    if (startedAt !== null && (!Number.isFinite(startedAt) || startedAt < 1 || startedAt >= completedAt)) {
      recordError.textContent = "开始时间必须早于结束时间。";
      return;
    }
    const interval = startedAt === null ? null : completedAt - startedAt;
    const durationMs = recordMinutes.value
      ? Math.round(recordMinutes.valueAsNumber * 60_000)
      : interval ?? 0;
    // Earlier versions accepted minute rounding on intervals up to 999 ms shorter.
    const unchangedTiming = editing && editing.startedAt === startedAt &&
      editing.completedAt === completedAt && editing.durationMs === durationMs;
    if (!Number.isSafeInteger(durationMs) || durationMs < 60_000 ||
        (interval !== null && durationMs > interval && !unchangedTiming)) {
      recordError.textContent = "专注时间至少为 1 分钟，且不能超过起止时间之间的时长。";
      return;
    }

    const id = editing?.id ?? crypto.randomUUID();
    const oldProject = editing?.projectId === recordProject.value ? editing : undefined;
    const projectId = recordProject.value || null;
    const taskName = recordTask.value.trim() || null;
    let saved: FocusSession | undefined;
    const updated = hooks.update(state => {
      const current = editing ? state.history.find(item => item.id === id) : undefined;
      if (editing && !current) return false;
      const project = projectId ? state.projects.find(item => item.id === projectId) : undefined;
      if (projectId && !project && !oldProject) return false;
      const session = {
        id, startedAt, completedAt, durationMs, taskName, projectId,
        projectName: project?.name ?? current?.projectName ?? null,
        taskId: current?.taskId ?? null,
      };
      if (!projectId) session.projectName = null;
      if (current) Object.assign(current, session);
      else {
        state.history.push(session);
        state.completedSessions += 1;
      }
      saved = session;
      return true;
    });
    if (!updated || !saved) {
      recordError.textContent = "这条记录或所选项目已变更。请关闭窗口后重新打开。";
      return;
    }
    recordEditor.close();
    hooks.reveal(saved);
    hooks.announce(editing ? "已更新专注记录。" : "已补录专注记录。");
  }, options);

  recordForm.addEventListener("input", () => { recordError.textContent = ""; }, options);

  function setProjectFields() {
    const current = hooks.getState().projects.find(project => project.id === projectSelect.value);
    projectName.value = current?.name ?? "";
    projectColor.value = current?.color ?? reportProjectColor(current?.id ?? "new-project");
    projectError.textContent = "";
  }

  function openProjects() {
    projectSelect.replaceChildren(
      new Option("新建项目", ""),
      ...hooks.getState().projects.map(project => new Option(project.name, project.id))
    );
    if (projectSelect.options.length > 1) projectSelect.selectedIndex = 1;
    setProjectFields();
    projectEditor.showModal();
  }

  projectSelect.addEventListener("change", setProjectFields, options);
  projectForm.addEventListener("submit", event => {
    event.preventDefault();
    const id = projectSelect.value;
    const name = projectName.value.trim();
    const color = projectColor.value;
    if (!name || !validFocusProjectColor(color)) {
      projectError.textContent = "请输入项目名称并选择颜色。";
      return;
    }
    const updated = hooks.update(state => {
      const existing = id ? state.projects.find(project => project.id === id) : undefined;
      if (id && !existing) return false;
      if (!existing) state.projects.push({ id: crypto.randomUUID(), name, color });
      else {
        Object.assign(existing, { name, color });
        for (const record of state.history) {
          if (record.projectId === id) record.projectName = name;
        }
        if (state.timer.projectId === id) state.timer.projectName = name;
      }
      return true;
    });
    if (!updated) {
      projectError.textContent = "这项项目已被删除。请重新打开项目设置。";
      return;
    }
    projectEditor.close();
    hooks.announce("已保存项目。");
  }, options);

  function requestDelete(record: FocusSession) {
    deleting = record;
    find("[data-report-delete-label]").textContent = [
      localDayKey(new Date(record.completedAt)), record.taskName, formatRecordedFocusDuration(record.durationMs),
    ].filter(Boolean).join(" · ");
    deleteDialog.showModal();
  }

  find("[data-report-delete-confirm]").addEventListener("click", () => {
    const id = deleting?.id;
    const updated = hooks.update(state => {
      const index = state.history.findIndex(record => record.id === id);
      if (index < 0) return false;
      const [removed] = state.history.splice(index, 1);
      state.completedSessions = Math.max(0, state.completedSessions - 1);
      const task = removed.taskId ? state.tasks.find(item => item.id === removed.taskId) : undefined;
      if (task) task.sessions = Math.max(0, task.sessions - 1);
      return true;
    });
    deleteDialog.close();
    hooks.announce(updated ? "已删除专注记录。" : "这条记录已被删除。");
  }, options);

  report.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    event.target.closest("[data-report-cancel]")?.closest("dialog")?.close();
  }, options);

  return { openRecord, openProjects, requestDelete };
}
