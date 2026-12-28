// Tangkee Blog integration for Flux Todo (MIT, Copyright Martin Krebs).
const fluxBridge = typeof fluxHost !== "undefined"
  ? fluxHost.bridge
  : window.frameElement?.closest("blog-flux-workspace")?.bridge;
const fluxNamespace = "tangkee:flux:";
const blogPreferenceKeys = ["taskColors", "sort", "exportReminder", "exportReminderDays"];
const fluxLocal = {
  getItem(key) {
    return window.localStorage.getItem(fluxNamespace + key);
  },
  setItem(key, value) {
    const name = fluxNamespace + key;
    const changed = window.localStorage.getItem(name) !== String(value);
    window.localStorage.setItem(name, value);
    if (typeof fluxHost !== "undefined" && changed && blogPreferenceKeys.includes(key)) {
      window.dispatchEvent(new Event("focus-preferences-saved"));
    }
  },
  removeItem(key) {
    window.localStorage.removeItem(fluxNamespace + key);
  },
  clear() {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(fluxNamespace)) window.localStorage.removeItem(key);
    }
  },
};

function applyBlogPreferences() {
  const settings = loadUiSettings();
  taskColorsEnabled = settings.taskColors !== "0";
  currentSort = settings.sort;
  exportReminderEnabled = settings.exportReminder !== "0";
  exportReminderDays = settings.exportReminderDays;
  render();
  checkExportReminder();
}

function reloadBlogTasks() {
  if (typeof fluxHost !== "undefined" && fluxHost.signal.aborted) return;
  boards = fluxBridge.loadBoards(boards);
  activateBoard(boards.some(board => board.id === currentBoardId) ? currentBoardId : boards[0].id);
  render();
}

function changeLinkedTask(todo, done) {
  const change = todo.blogTaskId && fluxBridge?.changeTodoistCompletion(todo.blogTaskId, done);
  if (!change) return false;
  render();
  void change.then(reloadBlogTasks).catch(error => {
    reloadBlogTasks();
    showToast(error instanceof Error ? error.message : "暂时无法同步到 Todoist。");
  });
  return true;
}

function parseBlogEstimate(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 99 ? number : null;
}

function setEmbeddedDueDate(preset) {
  const field = document.getElementById("new-todo-due");
  if (preset === "clear") {
    field.value = "";
    document.getElementById("new-todo-time").value = "";
  } else {
    const now = new Date();
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = preset === "tomorrow" ? 1 : preset === "next-week" ? 7 - ((date.getDay() + 6) % 7) : 0;
    date.setDate(date.getDate() + days);
    field.value = formatDateLocalISO(date);
  }
  updateFieldLabels();
}

window.addEventListener("message", event => {
  if (typeof fluxHost !== "undefined") return;
  if (!fluxBridge || event.source !== window.parent || event.origin !== location.origin ||
      event.data?.type !== "refresh-blog-tasks") return;
  if (typeof render !== "function" || document.activeElement?.matches("input, textarea, select")) return;
  reloadBlogTasks();
});

Object.assign(window.i18n.en, {
  appTitle: "TodoList", claim: "", addTitle: "新建任务", addBtn: "添加任务",
  tasksTitle: "任务清单", boardsLabel: "项目", placeholder: "输入任务名称…",
  historyTitle: "归档", archiveSection: "已完成任务", archiveEmpty: "暂无归档任务",
  archiveEmptySub: "完成的任务会显示在这里。", archiveRestore: "恢复任务",
  archiveDeletePermanent: "永久删除", archiveLogSection: "活动记录",
  ioTitle: "管理", exportLabel: "导出 JSON", exportCsvLabel: "导出 CSV", importLabel: "导入 JSON",
  viewTasks: "任务", viewNotes: "笔记", notesPlaceholder: "写一条笔记…", notesAdd: "保存",
  notesEmpty: "暂无笔记", notesEmptySub: "在上方新增笔记。",
  notesSave: "保存", notesCancel: "取消", notesDelete: "删除", notesEdit: "编辑",
  filterAll: "全部", filterOpen: "待办", filterDone: "已完成",
  sortLabel: "排序", sortManual: "手动", sortPriority: "优先级", sortDueDate: "截止日期", sortCreated: "创建时间",
  catPlaceholder: "输入标签，用逗号分隔", catAll: "全部标签",
  tabNew: "新建", tabTasks: "清单", tabHistory: "归档", tabHelp: "帮助", tabManage: "设置", helpTitle: "帮助",
  themeSettingLabel: "主题", themeSettingSub: "选择工作区配色。",
  darkModeSettingLabel: "外观", darkModeSettingSub: "跟随系统或手动切换。",
  darkModeAuto: "自动", darkModeLight: "浅色", darkModeDark: "深色",
  notifySettingLabel: "通知", notifySettingSub: "在任务到期时提醒。",
  colorPickerLabel: "颜色", boardDefault: "收件箱",
  boardAddPrompt: "输入项目名称", boardRenamePrompt: "输入新的项目名称",
  boardDeleteConfirm: "删除「%NAME%」及其中的 %COUNT% 项任务？", boardDeleteLast: "至少需要保留一个项目。",
  moveToBoardLabel: "移动到项目", moveToBoardCurrent: "当前项目", moveToBoardDone: "已移到「%NAME%」",
  tagManagerTitle: "标签", tagManagerEmpty: "暂无标签", tagManagerEmptySub: "编辑任务时可以添加标签。",
  tagManagerRename: "重命名", tagManagerDelete: "移除标签",
  tagManagerRenamePrompt: "输入新的标签名称", tagManagerCount: n => n + " 项任务",
  tagManagerDeleteConfirm: (tag, count) => "从 " + count + " 项任务中移除 #" + tag + "？",
  boardManagerTitle: "项目管理", boardManagerEmpty: "暂无其他项目",
  boardManagerEmptySub: "在任务页点击「新建项目」。", boardManagerCurrent: "当前项目",
  boardManagerAdd: "新建项目", boardManagerOpen: "打开", boardManagerRename: "重命名",
  boardManagerDelete: "删除项目", boardManagerCount: n => n + " 项任务",
  templateManagerTitle: "任务模板", templateEmpty: "暂无模板",
  templateEmptySub: "在新建任务页可以将常用任务保存为模板。",
  templateSaveLabel: "保存为模板", templateUseLabel: "载入模板", templateUpdateLabel: "更新模板",
  templateCancelLabel: "取消编辑", templateUse: "使用", templateEdit: "编辑", templateDelete: "删除",
  templateNamePrompt: "输入模板名称", quickActionsTitle: "任务操作",
  quickActionEdit: "编辑", quickActionDone: "标记完成", quickActionUndone: "恢复待办",
  quickActionTimerStart: "开始跟踪", quickActionTimerStop: "停止跟踪",
  quickActionPomodoro: "去专注", quickActionDelete: "删除", quickActionClose: "关闭",
  markdownHelp: "支持 Markdown 格式。",
  focusModeBtn: "专注模式", newOptionsShow: "更多选项", newOptionsHide: "收起选项",
  searchPlaceholder: "搜索任务或备注…", stats: (done, total) => total + " 项任务，已完成 " + done + " 项",
  emptyTodos: "暂无任务", emptyTodosSub: "点击「新建任务」添加一项。",
  emptyHistory: "暂无活动", emptyHistorySub: "任务活动会记录在这里。",
  badgeDone: "已完成", badgeCreated: "已添加", badgeDeleted: "已删除", badgeUndone: "已恢复",
  metaDone: "完成于", metaCreated: "创建于", toastExported: "已导出", toastImported: "已导入",
  toastStorageWarning: "浏览器无法保存全部更改。",
  editTitle: "编辑", deleteTitle: "删除", editSave: "保存", editCancel: "取消",
  confirmClearAll: "删除工作区内的全部任务、项目、笔记和模板？",
  confirmExportFirst: "先导出备份？", undoBtn: "撤销", toastUndo: "已撤销", btnYes: "确认", btnNo: "取消",
  headerBadges: [], priorityNone: "优先级", priorityHigh: "高优先级", priorityMedium: "中优先级", priorityLow: "低优先级",
  notePlaceholder: "任务备注（可选）", notePreviewToggle: "预览备注",
  newFieldPriority: "优先级", newFieldSchedule: "截止日期和时间", newFieldRecurrence: "重复规则",
  newFieldTags: "标签", newFieldNote: "备注", newGroupPlanning: "计划",
  metaDueToday: "今天到期", metaOverdue: "已逾期", metaDue: "截止",
  recurNone: "不重复", recurDaily: "每天", recurWeekly: "每周", recurBiweekly: "每两周", recurMonthly: "每月",
  recurDayNames: ["日", "一", "二", "三", "四", "五", "六"],
  recurDayNamesFull: ["周日", "周一", "周二", "周三", "周四", "周五", "周六"],
  recurLabelDaily: "每天重复", recurLabelWeekly: day => "每周 " + day,
  recurLabelBiweekly: day => "每两周 " + day, recurLabelMonthlyDay: day => "每月 " + day + " 日",
  recurLabelMonthlyLast: "每月最后一天", recurMonthlyLast: "最后一天", badgeRecurring: "重复任务",
  recurScheduled: "已排期", historyRecurring: "已生成下一次任务",
  formDate: "日期", formTime: "时间", calendarBtn: "日历", calendarListBtn: "列表",
  calendarToday: "今天", calendarNoTasks: "当天没有任务。",
  calendarMonthNames: Array.from({ length: 12 }, (_, index) => index + 1 + " 月"),
  calendarDayNamesShort: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
  pomodoroStart: "去专注", subtaskAdd: "添加子任务",
  subtaskProgress: (done, total) => done + " / " + total + " 个子任务",
  editGroupSubtasks: "子任务", timeTrackLabel: "用时", timeTrackShortStart: "计时", timeTrackShortStop: "停止",
  footerDisclaimer: "", footerProjectHint: "",
});
