import type { FocusTask } from "@/utils/focus";
import {
  compareTaskDueDates,
  parseTodoistEstimate,
  type TodoistItem,
} from "@/utils/todoist-task";
import {
  authorizeTodoist,
  disconnectTodoist,
  syncTodoistItems,
  takeTodoistReturn,
  todoistAccount,
} from "@/utils/todoist";

type TaskHooks = {
  getTasks: () => FocusTask[];
  importTasks: (accountId: string, items: TodoistItem[]) => number;
  syncTasks: (accountId: string, items: TodoistItem[]) => void;
  canSync: () => boolean;
};

const cursorKey = "tangkee:todoist:item-cursor";
const syncInterval = 60_000;

export function connectTodoistTasks(
  root: HTMLElement,
  hooks: TaskHooks,
  options: AddEventListenerOptions
) {
  const get = <T extends HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const open = get<HTMLButtonElement>("[data-todoist-open]");
  const status = get("[data-todoist-status]");
  const picker = get<HTMLDialogElement>("[data-todoist-dialog]");
  const pickerStatus = get("[data-todoist-picker-status]");
  const search = get<HTMLInputElement>("[data-todoist-search]");
  const searchContainer = get("[data-todoist-search-container]");
  const results = get<HTMLUListElement>("[data-todoist-results]");
  const template = get<HTMLTemplateElement>("[data-todoist-option]");
  const importButton = get<HTMLButtonElement>("[data-todoist-import]");
  const disconnect = get<HTMLButtonElement>("[data-todoist-disconnect]");
  let items: TodoistItem[] = [];
  const selected = new Set<string>();
  let syncing = false;
  let loadAttempt = 0;

  function showStatus(message: string) {
    status.textContent = message;
    status.hidden = !message;
  }

  function savedCursor(accountId: string) {
    try {
      const value = JSON.parse(sessionStorage.getItem(cursorKey) ?? "null");
      return value?.accountId === accountId && typeof value.cursor === "string"
        ? value.cursor
        : "*";
    } catch {
      return "*";
    }
  }

  function rememberCursor(accountId: string, cursor: string) {
    try {
      sessionStorage.setItem(cursorKey, JSON.stringify({ accountId, cursor }));
    } catch {
      // The next refresh can retrieve an active-task snapshot.
    }
  }

  function updateImportButton() {
    importButton.disabled = selected.size === 0;
    importButton.textContent = selected.size
      ? "导入 " + selected.size + " 项"
      : "导入";
  }

  function renderPicker() {
    const query = search.value.trim().toLocaleLowerCase();
    const visible = items.filter(item =>
      item.title.toLocaleLowerCase().includes(query)
    );
    results.replaceChildren(
      ...visible.map(item => {
        const row = template.content.firstElementChild!.cloneNode(
          true
        ) as HTMLLIElement;
        const field = row.querySelector("input")!;
        const { name, estimate } = parseTodoistEstimate(item.title);
        field.checked = selected.has(item.id);
        field.dataset.todoistItemId = item.id;
        row.querySelector("[data-todoist-title]")!.textContent = name;
        row.querySelector("[data-todoist-meta]")!.textContent = [
          item.dueDate ? "截止 " + item.dueDate : "",
          estimate ? estimate + " 个预计番茄" : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return row;
      })
    );

    if (items.length > 0) {
      pickerStatus.textContent = visible.length ? "" : "没有匹配的任务。";
    }
    updateImportButton();
  }

  async function openPicker() {
    const account = todoistAccount();
    if (!account) {
      open.disabled = true;
      try {
        await authorizeTodoist();
      } catch (error) {
        showStatus(
          error instanceof Error ? error.message : "无法打开 Todoist 授权。"
        );
        open.disabled = false;
      }
      return;
    }

    if (!picker.open) picker.showModal();
    const attempt = ++loadAttempt;
    items = [];
    selected.clear();
    search.value = "";
    searchContainer.hidden = true;
    renderPicker();
    pickerStatus.textContent = "正在读取 Todoist 任务…";
    try {
      const snapshot = await syncTodoistItems("*");
      if (
        options.signal?.aborted ||
        !picker.open ||
        attempt !== loadAttempt ||
        todoistAccount()?.id !== snapshot.accountId
      )
        return;
      if (hooks.canSync()) {
        hooks.syncTasks(snapshot.accountId, snapshot.items);
        if (savedCursor(snapshot.accountId) === "*") {
          rememberCursor(snapshot.accountId, snapshot.cursor);
        }
      }
      const linked = new Set(
        hooks
          .getTasks()
          .filter(task => task.todoist?.accountId === snapshot.accountId)
          .map(task => task.todoist!.id)
      );
      items = snapshot.items
        .filter(
          item =>
            item.title && !item.done && !item.deleted && !linked.has(item.id)
        )
        .sort((first, second) =>
          compareTaskDueDates(first.dueDate, second.dueDate)
        );
      searchContainer.hidden = items.length === 0;
      pickerStatus.textContent = items.length ? "" : "没有可导入的未完成任务。";
      renderPicker();
      void refresh();
    } catch (error) {
      if (attempt === loadAttempt) {
        pickerStatus.textContent =
          error instanceof Error ? error.message : "无法读取 Todoist 任务。";
      }
    }
  }

  async function refresh() {
    const account = todoistAccount();
    if (
      syncing ||
      !account ||
      !hooks.canSync() ||
      document.visibilityState !== "visible" ||
      !hooks.getTasks().some(task => task.todoist?.accountId === account.id)
    )
      return;

    syncing = true;
    try {
      const result = await syncTodoistItems(savedCursor(account.id));
      if (
        options.signal?.aborted ||
        todoistAccount()?.id !== result.accountId ||
        !hooks.canSync()
      )
        return;
      hooks.syncTasks(result.accountId, result.items);
      rememberCursor(result.accountId, result.cursor);
    } catch {
      // The next visible refresh will retry without advancing the cursor.
    } finally {
      syncing = false;
    }
  }

  open.addEventListener("click", () => void openPicker(), options);
  search.addEventListener("input", renderPicker, options);
  results.addEventListener(
    "change",
    event => {
      if (!(event.target instanceof HTMLInputElement)) return;
      const id = event.target.dataset.todoistItemId;
      if (!id) return;
      if (event.target.checked) selected.add(id);
      else selected.delete(id);
      updateImportButton();
    },
    options
  );

  importButton.addEventListener(
    "click",
    () => {
      const account = todoistAccount();
      if (!account || !selected.size) return;
      const count = hooks.importTasks(
        account.id,
        items.filter(item => selected.has(item.id))
      );
      if (count) {
        const permission = account.canWrite ? "" : " 这次授予了只读权限。";
        showStatus("已从 Todoist 导入 " + count + " 项任务。" + permission);
      } else {
        showStatus("选中的任务已在清单中。");
      }
      picker.close();
      void refresh();
    },
    options
  );

  disconnect.addEventListener(
    "click",
    () => {
      disconnectTodoist();
      picker.close();
      showStatus("已断开 Todoist。再次选择导入即可重新授权。");
    },
    options
  );

  document.addEventListener("visibilitychange", () => void refresh(), options);
  const timer = window.setInterval(() => void refresh(), syncInterval);
  options.signal?.addEventListener("abort", () => window.clearInterval(timer), {
    once: true,
  });

  const result = takeTodoistReturn();
  if (result === "connected") {
    void openPicker();
  } else if (result) {
    showStatus(
      result === "denied"
        ? "已取消 Todoist 授权。"
        : "Todoist 授权未完成，请重试。"
    );
  } else {
    void refresh();
  }

  return { refresh, showStatus };
}
