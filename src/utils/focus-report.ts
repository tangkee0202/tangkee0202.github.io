import type { FocusProject, FocusSession, FocusState } from "./focus";

export type ReportRange = "week" | "month" | "year";

export function localDayKey(date: Date) {
  return [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function startOfLocalDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function getFocusSummary(state: FocusState, now = new Date()) {
  const today = localDayKey(now);
  const focusDays = new Set<string>();
  let durationMs = 0;
  let todayDurationMs = 0;
  for (const session of state.history) {
    const dayKey = localDayKey(new Date(session.completedAt));
    durationMs += session.durationMs;
    if (dayKey === today) todayDurationMs += session.durationMs;
    focusDays.add(dayKey);
  }

  const day = startOfLocalDay(now);
  if (!focusDays.has(today)) day.setDate(day.getDate() - 1);
  let streak = 0;
  while (focusDays.has(localDayKey(day))) {
    streak += 1;
    day.setDate(day.getDate() - 1);
  }

  return {
    durationMs,
    todayDurationMs,
    visitedDays: state.visits.length,
    streak,
    legacyCount: Math.max(0, state.completedSessions - state.history.length),
  };
}

function periodBounds(range: ReportRange, offset: number, now: Date, weekStartsOn: 0 | 1) {
  if (range === "year") {
    const year = now.getFullYear() + offset;
    return { start: new Date(year, 0, 1), end: new Date(year + 1, 0, 1) };
  }
  if (range === "month") {
    const month = now.getMonth() + offset;
    return {
      start: new Date(now.getFullYear(), month, 1),
      end: new Date(now.getFullYear(), month + 1, 1),
    };
  }

  const start = startOfLocalDay(now);
  const daysSinceStart = (start.getDay() - weekStartsOn + 7) % 7;
  start.setDate(start.getDate() - daysSinceStart + offset * 7);
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  return { start, end };
}

export function getWeeklyFocusRounds(sessions: FocusSession[], now: Date, weekStartsOn: 0 | 1) {
  const { start, end } = periodBounds("week", 0, now, weekStartsOn);
  const startTime = start.getTime();
  const endTime = end.getTime();
  return sessions.filter(({ completedAt }) => completedAt >= startTime && completedAt < endTime).length;
}

export function getReportOffset(range: ReportRange, target: Date, now: Date, weekStartsOn: 0 | 1) {
  if (range === "year") return target.getFullYear() - now.getFullYear();
  if (range === "month") {
    return (target.getFullYear() - now.getFullYear()) * 12 + target.getMonth() - now.getMonth();
  }
  const current = periodBounds(range, 0, now, weekStartsOn).start;
  const selected = periodBounds(range, 0, target, weekStartsOn).start;
  return Math.round((selected.getTime() - current.getTime()) / (7 * 86_400_000));
}

function reportBucketBounds(date: Date, range: ReportRange, weekStartsOn: 0 | 1) {
  if (range === "year") return periodBounds("month", 0, date, weekStartsOn);
  if (range === "month") {
    const week = periodBounds("week", 0, date, weekStartsOn);
    const month = periodBounds("month", 0, date, weekStartsOn);
    return {
      start: week.start < month.start ? month.start : week.start,
      end: week.end > month.end ? month.end : week.end,
    };
  }
  const start = startOfLocalDay(date);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

const projectPalette = [
  "#326eae", "#257c69", "#9b5742", "#7351a7", "#b16a22", "#a34374", "#507e39", "#8a574d",
];

export function reportProjectColor(id: string) {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return projectPalette[hash % projectPalette.length];
}

export function buildReportProjects(projects: FocusProject[]) {
  const current = new Map(projects.map(project => [project.id, project]));
  return (record: FocusSession) => {
    const id = record.projectId;
    const project = id ? current.get(id) : undefined;
    return {
      id,
      name: id ? project?.name ?? record.projectName ?? "已归档项目" : "无项目",
      color: id ? project?.color ?? reportProjectColor(id) : "#798292",
    };
  };
}

export function getFocusPeriod(
  sessions: FocusSession[],
  range: ReportRange,
  offset: number,
  now = new Date(),
  weekStartsOn: 0 | 1 = 1,
  projects: FocusProject[] = []
) {
  const { start, end } = periodBounds(range, offset, now, weekStartsOn);
  const records = sessions
    .filter(
      session =>
        session.completedAt >= start.getTime() &&
        session.completedAt < end.getTime()
    )
    .sort((first, second) => second.completedAt - first.completedAt || first.id.localeCompare(second.id));
  const resolveProject = buildReportProjects(projects);
  const bucketTotals = new Map<number, { durationMs: number; groups: Map<string | null, number> }>();
  const projectTotals = new Map<string | null, ReturnType<typeof resolveProject> & { durationMs: number }>();
  let durationMs = 0;

  for (const session of records) {
    const key = reportBucketBounds(new Date(session.completedAt), range, weekStartsOn).start.getTime();
    const id = session.projectId ?? null;
    let bucket = bucketTotals.get(key);
    if (!bucket) {
      bucket = { durationMs: 0, groups: new Map() };
      bucketTotals.set(key, bucket);
    }
    bucket.durationMs += session.durationMs;
    bucket.groups.set(id, (bucket.groups.get(id) ?? 0) + session.durationMs);

    let project = projectTotals.get(id);
    if (!project) {
      project = { ...resolveProject(session), durationMs: 0 };
      projectTotals.set(id, project);
    }
    project.durationMs += session.durationMs;
    durationMs += session.durationMs;
  }

  const buckets = [];
  for (let date = start; date < end;) {
    const bounds = reportBucketBounds(date, range, weekStartsOn);
    const bucket = bucketTotals.get(bounds.start.getTime());
    const key = localDayKey(bounds.start);
    buckets.push({
      ...bounds,
      key: range === "year" ? key.slice(0, -3) : key,
      durationMs: bucket?.durationMs ?? 0,
      groups: bucket?.groups ?? new Map<string | null, number>(),
    });
    date = bounds.end;
  }

  const groups = [...projectTotals.values()].sort((a, b) => b.durationMs - a.durationMs);
  return { start, end, durationMs, buckets, records, groups, resolveProject };
}

export function formatFocusClock(durationMs: number) {
  const minutes = Math.round(durationMs / 60_000);
  return String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
}

export function formatFocusDuration(durationMs: number) {
  const minutes = Math.round(durationMs / 60_000);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;

  if (hours === 0) return minutes + " 分钟";
  if (remainder === 0) return hours + " 小时";
  return hours + " 小时 " + remainder + " 分钟";
}

export function formatRecordedFocusDuration(durationMs: number) {
  const seconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  const duration = formatFocusDuration(minutes * 60_000);
  return remainder === 0 ? duration : duration + " " + remainder + " 秒";
}

export function focusMinutes(durationMs: number) {
  return Number((durationMs / 60_000).toFixed(6));
}
