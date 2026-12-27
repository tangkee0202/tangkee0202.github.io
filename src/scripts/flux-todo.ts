import { selectFocusTask, finishElapsedTimer, storageKey, type FocusTask } from "@/utils/focus";
import { openFocusStore } from "@/utils/focus-storage";
import { announceFocusCompletion } from "@/utils/focus-alerts";
import { setFocusTaskDone } from "@/utils/focus-tasks";
import { legacyTaskPlan, restoreFluxDetails, type FocusPlanDetails } from "@/utils/focus-plan";
import { updateTodoistCompletion } from "@/utils/todoist";

type FluxTask = {
  id: number;
  text: string;
  done: boolean;
  created: number;
  completedAt?: number;
  priority?: FocusPlanDetails["priority"];
  categories?: FocusPlanDetails["categories"];
  recurrence?: FocusPlanDetails["recurrence"];
  color?: FocusPlanDetails["color"];
  subtasks?: FocusPlanDetails["subtasks"];
  note?: string;
  dueDate?: string;
  blogTaskId?: string;
  blogEstimate?: number | null;
  blogSessions?: number;
};

type FluxBoard = {
  id: number;
  name: string;
  todos: FluxTask[];
  history: unknown[];
  blogProjectId?: string | null;
};

type TaskFields = Pick<
  FocusTask,
  "name" | "done" | "notes" | "dueDate" | "projectId" | "estimate" | "plan" | "completedAt"
>;

function taskFields(task: FocusTask): TaskFields {
  return {
    name: task.name,
    done: task.done,
    notes: task.notes || undefined,
    dueDate: task.dueDate || undefined,
    projectId: task.projectId || undefined,
    estimate: task.estimate,
    plan: task.plan,
    completedAt: task.completedAt,
  };
}

function nextId(ids: Set<number>) {
  let id = 1;
  while (ids.has(id)) id += 1;
  ids.add(id);
  return id;
}

function createFluxBridge() {
  const store = openFocusStore();
  let knownProjects = new Map<string, string>();
  let knownTasks = new Map<string, TaskFields>();
  const deletedTasks = new Map<string, FocusTask>();
  const pendingTodoist = new Map<string, Promise<void>>();

  function currentState() {
    store.refresh();
    const { endsAt, durationMs } = store.state.timer;
    const finished = finishElapsedTimer(store.state);
    if (finished) {
      store.save();
      announceFocusCompletion(store.state.timerOptions, finished, store.state.timer.mode, endsAt, durationMs);
    }
    return store.state;
  }

  function loadBoards(oldBoards: FluxBoard[]) {
    const state = currentState();
    if (restoreFluxDetails(state, oldBoards)) store.save();
    const knownBoards = new Map(
      oldBoards.map(board => [board.blogProjectId, board])
    );
    const knownTodos = new Map(
      oldBoards.flatMap(board =>
        board.todos.map(todo => [todo.blogTaskId, todo])
      )
    );
    const boardIds = new Set(oldBoards.map(board => board.id));
    const taskIds = new Set(
      oldBoards.flatMap(board => board.todos.map(todo => todo.id))
    );
    const projects = [{ id: null, name: "收件箱" }, ...state.projects];
    const boards = projects.map(project => {
      const old = knownBoards.get(project.id);
      return {
        id: old?.id ?? nextId(boardIds),
        name: project.name,
        todos: [] as FluxTask[],
        history: old?.history ?? [],
        blogProjectId: project.id,
      };
    });
    const byProject = new Map(
      boards.map(board => [board.blogProjectId, board])
    );

    for (const task of state.tasks) {
      const old = knownTodos.get(task.id);
      const date = task.dueDate ?? "";
      const plan = task.plan;
      const dueDate = date && plan?.dueTime ? date + "T" + plan.dueTime : date;
      const board = byProject.get(task.projectId ?? null) ?? boards[0];
      board.todos.push({
        ...old,
        id: old?.id ?? nextId(taskIds),
        text: task.name,
        created: plan?.created ?? old?.created ?? Date.now(),
        done: task.done,
        completedAt: task.completedAt,
        priority: plan?.priority,
        categories: plan?.categories,
        recurrence: plan?.recurrence,
        color: plan?.color,
        subtasks: plan?.subtasks?.map(item => ({ ...item })),
        dueDate,
        note: task.notes ?? "",
        blogTaskId: task.id,
        blogEstimate: task.estimate,
        blogSessions: task.sessions,
      });
    }

    knownProjects = new Map(
      state.projects.map(project => [project.id, project.name])
    );
    knownTasks = new Map(state.tasks.map(task => [task.id, taskFields(task)]));
    return boards;
  }

  function saveBoards(boards: FluxBoard[]) {
    const state = currentState();
    const projects = new Map(
      state.projects.map(project => [project.id, project])
    );
    const existingTasks = new Map(state.tasks.map(task => [task.id, task]));
    const nextProjects = new Map<string, string>();
    const nextTasks = new Map<string, TaskFields>();
    const orderedTasks: FocusTask[] = [];

    for (const board of boards) {
      if (board.blogProjectId === undefined)
        board.blogProjectId = crypto.randomUUID();
      const projectId = board.blogProjectId;
      if (!projectId) continue;
      const name = board.name.trim() || "新项目";
      const current = projects.get(projectId);
      if (current && name !== knownProjects.get(projectId)) current.name = name;
      if (!current && !knownProjects.has(projectId))
        projects.set(projectId, { id: projectId, name });
      nextProjects.set(projectId, name);
    }
    for (const id of knownProjects.keys()) {
      if (!nextProjects.has(id)) projects.delete(id);
    }

    for (const board of boards) {
      const projectId =
        board.blogProjectId && projects.has(board.blogProjectId)
          ? board.blogProjectId
          : undefined;
      for (const todo of board.todos) {
        if (!todo.blogTaskId || nextTasks.has(todo.blogTaskId))
          todo.blogTaskId = crypto.randomUUID();
        const id = todo.blogTaskId;
        const previous = knownTasks.get(id);
        const existing = existingTasks.get(id) ?? deletedTasks.get(id);
        const date = todo.dueDate?.slice(0, 10);
        const estimate = todo.blogEstimate;
        const values: TaskFields = {
          name: todo.text.trim(),
          done: todo.done,
          completedAt: todo.done && todo.completedAt && Number.isSafeInteger(todo.completedAt)
            ? todo.completedAt : undefined,
          plan: legacyTaskPlan(todo),
          projectId,
          dueDate: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
          notes: todo.note?.trim() || undefined,
          estimate:
            typeof estimate === "number" &&
            Number.isInteger(estimate) &&
            estimate >= 1 &&
            estimate <= 99
              ? estimate
              : null,
        };
        if (!values.name || (!existing && previous)) continue;
        const changed = Object.entries(values).filter(
          ([key, value]) =>
            !previous || (key === "plan" ? JSON.stringify(previous.plan) !== JSON.stringify(value)
              : previous[key as keyof TaskFields] !== value)
        );
        const task = existing
          ? Object.assign(existing, Object.fromEntries(changed))
          : { id, sessions: 0, ...values };
        nextTasks.set(id, values);
        orderedTasks.push(task);
        todo.blogSessions = task.sessions;
        deletedTasks.delete(id);
      }
    }

    for (const task of state.tasks) {
      if (nextTasks.has(task.id)) continue;
      if (knownTasks.has(task.id)) deletedTasks.set(task.id, task);
      else orderedTasks.push(task);
    }
    for (const task of orderedTasks) {
      if (task.projectId && !projects.has(task.projectId))
        delete task.projectId;
    }

    state.projects = [...projects.values()];
    state.tasks = orderedTasks;
    if (
      !state.tasks.some(task => task.id === state.selectedTaskId && !task.done)
    )
      state.selectedTaskId = null;

    if (!store.save()) return false;
    knownProjects = nextProjects;
    knownTasks = nextTasks;
    return true;
  }

  function openFocus(taskId: string | undefined) {
    const state = currentState();
    const task = state.tasks.find(item => item.id === taskId && !item.done);
    if (!task) return false;
    selectFocusTask(state, task);
    if (!store.save()) return false;
    window.location.assign("/focus/");
    return true;
  }

  function changeTodoistCompletion(taskId: string, done: boolean) {
    const task = currentState().tasks.find(item => item.id === taskId);
    const link = task?.todoist;
    if (!link) return;
    const pending = pendingTodoist.get(taskId);
    if (pending) return pending;

    const request = updateTodoistCompletion(link, done).then(result => {
      const state = currentState();
      const latest = state.tasks.find(item => item.id === taskId);
      if (latest?.todoist?.id !== link.id || latest.todoist.accountId !== link.accountId) return;
      setFocusTaskDone(state, latest, result.done);
      if (result.next) latest.dueDate = result.next.dueDate ?? undefined;
      if (!store.save()) throw new Error("Todoist 已同步，浏览器无法保存本地任务。");
    }).finally(() => pendingTodoist.delete(taskId));

    pendingTodoist.set(taskId, request);
    return request;
  }

  return { loadBoards, saveBoards, openFocus, changeTodoistCompletion };
}

function fitFluxFrame(frame: HTMLIFrameElement, signal: AbortSignal) {
  const viewport = window.visualViewport;
  const header = document.getElementById("main-header");
  let contentSize: ResizeObserver | undefined;
  let pending: number | undefined;

  function updateViewport() {
    pending = undefined;
    const root = frame.contentDocument?.documentElement;
    if (!root) return;
    const bounds = frame.getBoundingClientRect();
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    const top = Math.max(0, viewportTop - bounds.top, (header?.getBoundingClientRect().bottom ?? 0) - bounds.top);
    const bottom = Math.max(0, bounds.bottom - viewportBottom);
    root.style.setProperty("--embed-top", `${Math.round(top)}px`);
    root.style.setProperty("--embed-bottom", `${Math.round(bottom)}px`);
    root.style.setProperty("--embed-visible-height", `${Math.max(0, Math.floor(bounds.height - top - bottom))}px`);
  }

  function scheduleViewport() {
    pending ??= requestAnimationFrame(updateViewport);
  }

  frame.addEventListener("load", () => {
    contentSize?.disconnect();
    const app = frame.contentDocument?.querySelector<HTMLElement>(".app");
    if (!app) return;

    const expand = () => {
      frame.style.setProperty("--workspace-height", `${app.offsetHeight}px`);
      scheduleViewport();
    };
    contentSize = new ResizeObserver(expand);
    contentSize.observe(app);
    expand();
  }, { signal });

  const options = { signal, passive: true };
  window.addEventListener("scroll", scheduleViewport, options);
  window.addEventListener("resize", scheduleViewport, options);
  viewport?.addEventListener("scroll", scheduleViewport, options);
  viewport?.addEventListener("resize", scheduleViewport, options);

  const theme = new MutationObserver(() => {
    const workspace = frame.contentWindow;
    workspace?.postMessage({ type: "blog-theme-changed" }, location.origin);
  });
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  signal.addEventListener("abort", () => {
    theme.disconnect();
    contentSize?.disconnect();
    if (pending !== undefined) cancelAnimationFrame(pending);
  }, { once: true });
}

class BlogFluxWorkspace extends HTMLElement {
  bridge?: ReturnType<typeof createFluxBridge>;
  private cleanup?: () => void;

  connectedCallback() {
    if (this.cleanup) return;
    const frame = this.querySelector("iframe")!;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    this.bridge = createFluxBridge();
    fitFluxFrame(frame, controller.signal);
    frame.src = "/flux-todo/workspace.html";

    const refresh = () => {
      if (document.visibilityState === "visible") {
        frame.contentWindow?.postMessage(
          { type: "refresh-blog-tasks" },
          location.origin
        );
      }
    };
    window.addEventListener(
      "storage",
      event => {
        if (event.key === storageKey || event.key === null) refresh();
      },
      options
    );
    window.addEventListener("focus-cloud-merged", refresh, options);
    document.addEventListener("visibilitychange", refresh, options);
    this.cleanup = () => controller.abort();
  }

  disconnectedCallback() {
    this.cleanup?.();
    this.cleanup = undefined;
    this.bridge = undefined;
  }
}

customElements.define("blog-flux-workspace", BlogFluxWorkspace);
