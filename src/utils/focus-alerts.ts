import { modeLabels, type FocusMode } from "./focus";

let worker: Promise<ServiceWorkerRegistration | undefined> | undefined;

function notificationWorker() {
  if (!("serviceWorker" in navigator)) return Promise.resolve(undefined);
  return worker ??= navigator.serviceWorker.register("/focus-notification-sw.js", { scope: "/focus/" })
    .then(registration => registration.active ? registration : navigator.serviceWorker.ready)
    .catch(() => undefined);
}

export async function enableFocusNotifications() {
  if (typeof Notification === "undefined") return false;
  try {
    const permission = Notification.permission === "default"
      ? await Notification.requestPermission() : Notification.permission;
    if (permission === "granted") void notificationWorker();
    return permission === "granted";
  } catch {
    return false;
  }
}

export async function notifyFocus(title: string, body: string, tag: string) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    new Notification(title, { body, tag });
  } catch {
    const registration = await notificationWorker();
    await registration?.showNotification(title, { body, tag }).catch(() => {});
  }
}

const effectsInPage = new Map<string, string>();

export function runFocusEffect(type: string, key: string, effect: () => void) {
  const storageKey = "tangkee:focus:effect:" + type;
  const claim = () => {
    if (effectsInPage.get(type) === key) return;
    try {
      if (localStorage.getItem(storageKey) === key) return;
      localStorage.setItem(storageKey, key);
    } catch {
      // Keep deduplication within this tab when browser storage is blocked.
    }
    effectsInPage.set(type, key);
    effect();
  };
  if (navigator.locks) void navigator.locks.request(storageKey, claim).catch(claim);
  else claim();
}

export function announceFocusCompletion(
  options: { notifications: boolean; webhookUrl: string },
  finished: FocusMode,
  next: FocusMode,
  deadline: number,
  durationMs: number,
  onWebhookError?: () => void,
) {
  const key = String(deadline);
  if (options.notifications) {
    runFocusEffect("completion", key, () => {
      void notifyFocus(modeLabels[finished] + "结束", "下一轮 · " + modeLabels[next], "tangkee-focus-completed");
    });
  }
  if (options.webhookUrl && finished === "focus") {
    runFocusEffect("webhook", key, () => {
      void fetch(options.webhookUrl, {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: "focus.completed",
          id: key,
          completedAt: new Date(deadline).toISOString(),
          durationMinutes: durationMs / 60_000,
        }),
        signal: AbortSignal.timeout(10_000),
      }).then(response => {
        if (!response.ok) onWebhookError?.();
      }).catch(() => onWebhookError?.());
    });
  }
}
