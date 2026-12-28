import type { FocusSession, FocusState } from "@/utils/focus";
import {
  focusMinutes,
  formatFocusClock,
  formatFocusDuration,
  formatRecordedFocusDuration,
  getFocusPeriod,
  getFocusSummary,
  getReportOffset,
  localDayKey,
  type ReportRange,
} from "@/utils/focus-report";
import { focusRetentionCutoff } from "@/utils/focus-retention";
import { connectReportEditors, localReportDateTime } from "./focus-report-editor";

const shortDate = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
const fullDate = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "short", day: "numeric" });
const monthLabel = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" });
const timeFields = { hour: "2-digit", minute: "2-digit" } as const;
const clocks = {
  "12": new Intl.DateTimeFormat("zh-CN", { ...timeFields, hourCycle: "h12" }),
  "24": new Intl.DateTimeFormat("zh-CN", { ...timeFields, hourCycle: "h23" }),
};
const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
const rangeLabels = {
  week: { period: "周", bucket: "每日" },
  month: { period: "月", bucket: "每周" },
  year: { period: "年", bucket: "每月" },
};
const pageSize = 10;

type Period = ReturnType<typeof getFocusPeriod>;
type ReportHooks = {
  getState: () => FocusState;
  beforeOpen: () => void;
  update: (change: (state: FocusState) => boolean) => boolean;
};

function csvCell(value: string | number) {
  let text = String(value);
  if (typeof value === "string" && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function lastIncludedDay(end: Date) {
  const lastDay = new Date(end);
  lastDay.setDate(lastDay.getDate() - 1);
  return lastDay;
}

function downloadPeriod(period: Period, range: ReportRange) {
  const lines = [
    ["开始时间（本地）", "结束时间（本地）", "项目", "任务", "实际分钟"],
    ...period.records.map(record => [
      record.startedAt === null ? "" : localReportDateTime(record.startedAt).replace("T", " "),
      localReportDateTime(record.completedAt).replace("T", " "),
      period.resolveProject(record).name,
      record.taskName ?? "",
      focusMinutes(record.durationMs),
    ]),
  ].map(cells => cells.map(csvCell).join(","));
  const csv = new Blob(["\ufeff" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(csv);
  const link = document.createElement("a");
  link.href = url;
  link.download = rangeLabels[range].period + "专注记录-" + localDayKey(period.start) + ".csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function connectFocusReport(root: HTMLElement, hooks: ReportHooks, options: AddEventListenerOptions) {
  const dialog = root.querySelector<HTMLDialogElement>("[data-focus-report]")!;
  const open = root.querySelector<HTMLButtonElement>("[data-report-open]")!;
  const get = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const tabs = Array.from(dialog.querySelectorAll<HTMLButtonElement>("[data-report-tab]"));
  const summary = get("[data-report-summary]");
  const detail = get("[data-report-detail]");
  const filters = get("[data-report-filters]");
  const rangeButtons = dialog.querySelectorAll<HTMLButtonElement>("[data-report-range]");
  const previous = get<HTMLButtonElement>("[data-report-previous]");
  const next = get<HTMLButtonElement>("[data-report-next]");
  const pagePrevious = get<HTMLButtonElement>("[data-report-page-prev]");
  const pageNext = get<HTMLButtonElement>("[data-report-page-next]");
  const download = get<HTMLButtonElement>("[data-report-download]");
  const chart = get("[data-report-chart]");
  const rows = get("[data-report-rows]");
  const clone = <T extends HTMLElement>(selector: string) =>
    get<HTMLTemplateElement>(selector).content.firstElementChild!.cloneNode(true) as T;

  let range: ReportRange = "week";
  let anchor: Date | undefined;
  let page = 0;
  let selection: string | undefined;
  let revealRecord: string | undefined;
  let selectedTab = tabs[0];

  function periodFor(state: FocusState, now: Date) {
    const { weekStartsOn } = state.timerOptions;
    const target = anchor ? new Date(Math.max(anchor.getTime(), focusRetentionCutoff(now))) : now;
    const offset = getReportOffset(range, target, now, weekStartsOn);
    return getFocusPeriod(state.history, range, offset, now, weekStartsOn, state.projects);
  }

  function selectDay(button: HTMLButtonElement) {
    for (const item of chart.querySelectorAll<HTMLButtonElement>("[data-report-day]")) {
      item.setAttribute("aria-pressed", String(item === button));
    }
    get("[data-report-chart-selection]").textContent = button.getAttribute("aria-label");
  }

  function paintProject(item: Element, color: string) {
    item.querySelector<HTMLElement>(".project-swatch")!.style.setProperty("--project-color", color);
  }

  function renderSummary(period: Period, now: Date, cutoff: number) {
    const activeDay = document.activeElement instanceof HTMLButtonElement
      ? document.activeElement.dataset.reportDay : undefined;
    const peakMinutes = Math.max(1, ...period.buckets.map(bucket => Math.ceil(bucket.durationMs / 60_000)));
    const scale = Math.ceil(peakMinutes / 4);
    const maxDuration = scale * 4 * 60_000;
    get("[data-report-ticks]").replaceChildren(...[4, 3, 2, 1, 0].map(tick => {
      const label = document.createElement("span");
      label.textContent = formatFocusClock(tick * scale * 60_000);
      return label;
    }));
    chart.setAttribute("aria-label", rangeLabels[range].bucket + "专注时长");
    chart.style.setProperty("--report-columns", String(period.buckets.length));
    const bars = period.buckets.map(({ start, end, key, durationMs, groups }) => {
      const button = clone<HTMLButtonElement>("[data-report-bar]");
      button.dataset.reportDay = key;
      const fill = button.querySelector<HTMLElement>("[data-report-bar-fill]")!;
      fill.style.setProperty("--report-height", (durationMs / maxDuration) * 100 + "%");
      const caption = button.querySelector<HTMLElement>("[data-report-day-label]")!;
      let dateLabel = shortDate.format(start);
      if (range === "week") {
        caption.textContent = "周" + weekdays[start.getDay()];
        const day = button.querySelector<HTMLElement>("[data-report-day-date]")!;
        day.textContent = (start.getMonth() + 1) + "/" + start.getDate();
        day.hidden = false;
      } else if (range === "month") {
        const lastDay = lastIncludedDay(end);
        caption.textContent = start.getDate() === lastDay.getDate()
          ? start.getDate() + "日" : start.getDate() + "–" + lastDay.getDate() + "日";
        if (start.getDate() !== lastDay.getDate()) dateLabel += " — " + shortDate.format(lastDay);
      } else {
        caption.textContent = start.getMonth() + 1 + "月";
        dateLabel = monthLabel.format(start);
      }
      const breakdown = [dateLabel];
      if (end.getTime() <= cutoff) {
        button.dataset.reportUnavailable = "";
        breakdown.push("超出记录保留期");
      } else if (start > now) {
        button.dataset.reportUnavailable = "";
        breakdown.push("尚未开始");
      } else {
        breakdown.push(formatRecordedFocusDuration(durationMs));
        if (start.getTime() < cutoff) breakdown.push("仅统计保留期内的记录");
      }
      for (const group of period.groups) {
        const duration = groups.get(group.id);
        if (!duration) continue;
        const segment = clone<HTMLElement>("[data-report-bar-segment]");
        segment.style.setProperty("--segment-height", (duration / durationMs) * 100 + "%");
        segment.style.setProperty("--project-color", group.color);
        fill.append(segment);
        breakdown.push(group.name + " " + formatFocusDuration(duration));
      }
      button.setAttribute("aria-label", breakdown.join(" · "));
      button.title = breakdown.join(" · ");
      return button;
    });

    chart.replaceChildren(...bars);
    const latestRecorded = period.buckets.findLastIndex(bucket => bucket.durationMs > 0);
    const current = period.buckets.findIndex(bucket => bucket.start <= now && now < bucket.end);
    const day = bars.find(button => button.dataset.reportDay === selection) ??
      bars[latestRecorded] ?? bars[current] ??
      bars.find(button => !button.hasAttribute("data-report-unavailable")) ?? bars[0];
    selectDay(day);
    if (activeDay) bars.find(button => button.dataset.reportDay === activeDay)?.focus();
    get("[data-report-chart-empty]").hidden = period.records.length > 0;

    get("[data-report-project-totals]").replaceChildren(...period.groups.map(group => {
      const row = clone<HTMLTableRowElement>("[data-report-project-row]");
      row.querySelector("[data-report-project-name]")!.textContent = group.name;
      row.querySelector("[data-report-project-duration]")!.textContent = formatFocusClock(group.durationMs);
      paintProject(row, group.color);
      return row;
    }));
    get("[data-report-project-total]").textContent = formatFocusClock(period.durationMs);
  }

  function renderDetail(period: Period, state: FocusState) {
    if (revealRecord) {
      const index = period.records.findIndex(record => record.id === revealRecord);
      if (index >= 0) page = Math.floor(index / pageSize);
    }
    const pageCount = Math.max(1, Math.ceil(period.records.length / pageSize));
    page = Math.min(page, pageCount - 1);
    const activeRow = document.activeElement?.closest<HTMLElement>("[data-record-id]");
    const clock = clocks[state.timerOptions.hourFormat];
    const slice = period.records.slice(page * pageSize, (page + 1) * pageSize);
    rows.replaceChildren(...slice.map(record => {
      const row = clone<HTMLTableRowElement>("[data-report-row]");
      row.dataset.recordId = record.id;
      const completedAt = new Date(record.completedAt);
      const date = row.querySelector<HTMLTimeElement>("[data-record-date]")!;
      date.dateTime = localDayKey(completedAt);
      date.textContent = fullDate.format(completedAt);
      const end = row.querySelector<HTMLTimeElement>("[data-record-end]")!;
      end.dateTime = completedAt.toISOString();
      end.textContent = (record.startedAt === null ? "结束 " : "") + clock.format(completedAt);
      end.title = localReportDateTime(record.completedAt).replace("T", " ");
      const start = row.querySelector<HTMLTimeElement>("[data-record-start]")!;
      if (record.startedAt !== null) {
        const startedAt = new Date(record.startedAt);
        const formatDate = startedAt.getFullYear() === completedAt.getFullYear() ? shortDate : fullDate;
        const datePrefix = localDayKey(startedAt) === localDayKey(completedAt) ? "" : formatDate.format(startedAt) + " ";
        start.hidden = false;
        row.querySelector<HTMLElement>("[data-record-separator]")!.hidden = false;
        start.dateTime = startedAt.toISOString();
        start.textContent = datePrefix + clock.format(startedAt);
        start.title = localReportDateTime(record.startedAt).replace("T", " ");
      }
      const project = period.resolveProject(record);
      row.querySelector("[data-record-project]")!.textContent = project.name;
      row.querySelector("[data-report-task]")!.textContent = record.taskName ?? "未关联任务";
      row.querySelector("[data-report-duration]")!.textContent = formatRecordedFocusDuration(record.durationMs);
      row.querySelector("[data-report-record-actions]")!.setAttribute("aria-label",
        "记录操作 " + (record.taskName ?? project.name) + " " + clock.format(completedAt));
      paintProject(row, project.color);
      return row;
    }));

    const hasRecords = period.records.length > 0;
    get("[data-report-record-count]").textContent =
      period.records.length + " 条 · " + formatRecordedFocusDuration(period.durationMs);
    get("[data-report-table]").hidden = !hasRecords;
    get("[data-report-detail-empty]").hidden = hasRecords;
    get("[data-report-pagination]").hidden = pageCount === 1;
    get("[data-report-page-number]").textContent = (page + 1) + " / " + pageCount;
    pagePrevious.disabled = page === 0;
    pageNext.disabled = page + 1 >= pageCount;
    download.disabled = !hasRecords;

    if (activeRow || revealRecord) {
      const id = revealRecord ?? activeRow?.dataset.recordId;
      const row = Array.from(rows.children).find(child => (child as HTMLElement).dataset.recordId === id);
      const fallback = get<HTMLButtonElement>("[data-report-insert]");
      (row?.querySelector<HTMLButtonElement>("[data-report-record-actions]") ?? fallback).focus();
    }
    revealRecord = undefined;
  }

  function render() {
    if (!dialog.open) return;
    const now = new Date();
    const state = hooks.getState();
    const cutoff = focusRetentionCutoff(now);
    const activity = getFocusSummary(state, now);
    const period = periodFor(state, now);
    get("[data-report-total]").textContent = formatFocusDuration(activity.todayDurationMs);
    get("[data-report-visits]").textContent = activity.visitedDays + " 天";
    get("[data-report-streak]").textContent = activity.streak + " 天";
    const legacy = get("[data-report-legacy]");
    legacy.hidden = activity.legacyCount === 0;
    legacy.textContent = "较早的 " + activity.legacyCount + " 轮已计入番茄数，缺少日期和时长记录。";
    const periodLabel = rangeLabels[range].period;
    get("[data-report-period-heading]").textContent = periodLabel + "专注时长";
    get("[data-report-detail-heading]").textContent = periodLabel + "专注记录";
    get("[data-report-period-total]").textContent = formatRecordedFocusDuration(period.durationMs);
    get("[data-report-retention]").hidden = period.start.getTime() >= cutoff;
    const lastDay = lastIncludedDay(period.end);
    const endDate = period.start.getFullYear() === lastDay.getFullYear() ? shortDate : fullDate;
    const label = range === "year" ? period.start.getFullYear() + "年"
      : range === "month" ? monthLabel.format(period.start)
      : fullDate.format(period.start) + " — " + endDate.format(lastDay);
    get("[data-report-date-range]").textContent = label;
    previous.disabled = period.start.getTime() <= cutoff;
    next.disabled = period.end > now;
    for (const button of rangeButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.reportRange === range));
    }

    if (selectedTab.dataset.reportTab === "summary") renderSummary(period, now, cutoff);
    else renderDetail(period, state);
  }

  const editors = connectReportEditors(dialog, {
    ...hooks,
    reveal(record: FocusSession) {
      anchor = new Date(record.completedAt);
      revealRecord = record.id;
      selection = undefined;
      render();
    },
    announce(message: string) {
      get("[data-report-status]").textContent = message;
    },
  }, options);

  function activateTab(tab: HTMLButtonElement) {
    selectedTab = tab;
    const showSummary = tab.dataset.reportTab === "summary";
    for (const item of tabs) {
      item.tabIndex = item === tab ? 0 : -1;
      item.setAttribute("aria-selected", String(item === tab));
    }
    get(showSummary ? "[data-report-filter-anchor]" : "[data-report-detail-filter-anchor]").append(filters);
    summary.hidden = !showSummary;
    detail.hidden = showSummary;
    render();
    tab.focus();
  }

  function changePeriod() {
    selection = undefined;
    page = 0;
    render();
  }

  open.addEventListener("click", () => {
    hooks.beforeOpen();
    dialog.showModal();
    render();
    selectedTab.focus();
  }, options);

  for (const tab of tabs) tab.addEventListener("click", () => activateTab(tab), options);
  get("[data-report-tabs]").addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Home") activateTab(tabs[0]);
    else if (event.key === "End") activateTab(tabs[tabs.length - 1]);
    else activateTab(tabs.find(tab => tab !== selectedTab)!);
  }, options);

  for (const button of rangeButtons) {
    button.addEventListener("click", () => {
      const nextRange = button.dataset.reportRange as ReportRange;
      if (nextRange === range) return;
      range = nextRange;
      changePeriod();
    }, options);
  }

  function movePeriod(direction: -1 | 1) {
    const now = new Date();
    const state = hooks.getState();
    const period = periodFor(state, now);
    anchor = direction === -1 ? new Date(period.start.getTime() - 1) : period.end;
    if (getReportOffset(range, anchor, now, state.timerOptions.weekStartsOn) === 0) anchor = undefined;
    changePeriod();
    if (direction === 1 && next.disabled) previous.focus();
    if (direction === -1 && previous.disabled) next.focus();
  }
  previous.addEventListener("click", () => movePeriod(-1), options);
  next.addEventListener("click", () => movePeriod(1), options);
  pagePrevious.addEventListener("click", () => {
    page -= 1;
    render();
    if (pagePrevious.disabled) pageNext.focus();
  }, options);
  pageNext.addEventListener("click", () => {
    page += 1;
    render();
    if (pageNext.disabled) pagePrevious.focus();
  }, options);
  chart.addEventListener("click", event => {
    const day = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("[data-report-day]") : null;
    if (!day) return;
    selection = day.dataset.reportDay;
    selectDay(day);
  }, options);

  get("[data-report-projects-open]").addEventListener("click", () => {
    hooks.beforeOpen();
    editors.openProjects();
  }, options);
  get("[data-report-insert]").addEventListener("click", () => {
    hooks.beforeOpen();
    const now = new Date();
    const period = periodFor(hooks.getState(), now);
    editors.openRecord(Math.min(now.getTime(), period.end.getTime() - 1000));
  }, options);
  download.addEventListener("click", () => {
    hooks.beforeOpen();
    downloadPeriod(periodFor(hooks.getState(), new Date()), range);
  }, options);

  rows.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>("button");
    const row = button?.closest<HTMLTableRowElement>("[data-record-id]");
    if (!button || !row) return;
    const action = button.dataset.reportRecordAction;
    if (action) {
      const id = row.dataset.recordId;
      hooks.beforeOpen();
      const record = hooks.getState().history.find(item => item.id === id);
      if (!record) return;
      if (action === "edit") editors.openRecord(record.completedAt, record);
      else editors.requestDelete(record);
      return;
    }
    if (!button.hasAttribute("data-report-record-actions")) return;
    const wasOpen = button.getAttribute("aria-expanded") === "true";
    for (const control of rows.querySelectorAll<HTMLButtonElement>("[data-report-record-actions]")) {
      const open = control === button && !wasOpen;
      control.setAttribute("aria-expanded", String(open));
      control.parentElement!.querySelector<HTMLElement>("[data-report-record-menu]")!.hidden = !open;
    }
  }, options);

  return render;
}
