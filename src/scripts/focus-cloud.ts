import { createClient, type RealtimeChannel, type Session } from "@supabase/supabase-js";
import {
  captureCloudEntries, cloudChanges, reconcileCloud, type CloudEntry, type SyncReply,
} from "@/utils/focus-cloud";
import { openFocusStore } from "@/utils/focus-storage";
import { storageKey } from "@/utils/focus";
import { readFluxPlans, restoreFluxDetails } from "@/utils/focus-plan";
import {
  applyPreferences, capturePreferences, changedPreferences, focusPreferencesSaved,
  fluxPreferencesMerged, isFluxPreferenceStorage, readPreferences,
} from "@/utils/focus-preferences";

const cacheKey = "tangkee:focus:cloud:v1";
const preferencesCacheKey = "tangkee:focus:cloud-preferences:v1";
const syncLock = "tangkee:focus:cloud-sync";
const batchSize = 100;
const endpoint: string | undefined = import.meta.env.PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, "");
const key: string | undefined = import.meta.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
const client = endpoint?.startsWith("https://") && key?.startsWith("sb_publishable_")
  ? createClient(endpoint, key, { auth: { flowType: "pkce", detectSessionInUrl: true } })
  : undefined;

type Cache = { endpoint: string; owner: string; entries: CloudEntry[] };

function readCache(): Cache | null {
  try {
    const cache = JSON.parse(localStorage.getItem(cacheKey) ?? "null") as Cache | null;
    return cache && typeof cache.endpoint === "string" && typeof cache.owner === "string" &&
      Array.isArray(cache.entries) ? cache : null;
  } catch {
    return null;
  }
}

function validReply(reply: unknown): reply is SyncReply {
  if (!reply || typeof reply !== "object") return false;
  const value = reply as SyncReply;
  return Number.isFinite(value.cutoff) && value.cutoff > 0 &&
    Number.isSafeInteger(value.conflicts) && Array.isArray(value.entries) &&
    value.entries.every(entry => {
      if (!entry || typeof entry.id !== "string" || !Number.isSafeInteger(entry.revision) ||
          !["task", "session", "project"].includes(entry.kind)) return false;
      if (entry.payload === null) return true;
      if (entry.payload?.id !== entry.id) return false;
      if (entry.kind === "session") {
        return Number.isSafeInteger(entry.payload.completedAt) && Number.isSafeInteger(entry.payload.durationMs);
      }
      if (typeof entry.payload.name !== "string") return false;
      return entry.kind === "project" || (typeof entry.payload.done === "boolean" &&
        Number.isSafeInteger(entry.payload.sessions) &&
        (entry.payload.estimate === null || Number.isSafeInteger(entry.payload.estimate)));
    });
}

function connectCloud(root: HTMLElement) {
  const get = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const button = get<HTMLButtonElement>("[data-cloud-open]");
  const dialog = get<HTMLDialogElement>("[data-cloud-dialog]");
  const status = get("[data-cloud-status]");
  const identity = get("[data-cloud-identity]");
  const login = get<HTMLButtonElement>("[data-cloud-login]");
  const enable = get<HTMLButtonElement>("[data-cloud-enable]");
  const manual = get<HTMLButtonElement>("[data-cloud-sync]");
  const logout = get<HTMLButtonElement>("[data-cloud-logout]");
  const lifetime = new AbortController();
  const options = { signal: lifetime.signal };
  const store = openFocusStore();
  let owner: string | undefined;
  let displayName = "";
  let waiting = false;
  let turningOn = false;
  let scheduled = 0;
  let text = "";
  let connected = false;
  let resync = false;
  let channel: RealtimeChannel | undefined;

  function currentCache(saved = readCache()) {
    if (!saved || saved.endpoint !== endpoint || saved.owner !== owner) return null;
    return saved;
  }

  function hasBindingConflict(saved = readCache()) {
    if (!owner) return false;
    const binding = store.state.cloudBinding;
    return Boolean(
      (saved && !currentCache(saved)) || (binding && binding !== endpoint + "|" + owner)
    );
  }

  function render() {
    const existing = readCache();
    const conflict = hasBindingConflict(existing);
    connected = Boolean(!conflict && currentCache(existing));
    identity.hidden = !owner;
    identity.textContent = displayName;
    login.hidden = !client || Boolean(owner);
    enable.hidden = !client || !owner || connected || conflict || waiting || !text;
    manual.hidden = !connected;
    logout.hidden = !owner;
    for (const control of [login, enable, manual, logout]) control.disabled = waiting || turningOn;
    button.textContent = connected ? "云同步已开启" : "云同步";
    status.textContent = !client
      ? "请先配置本站的 Supabase 项目。"
      : conflict ? "此浏览器的数据已绑定另一个账号或项目。请用原账号同步，避免把本地历史传给其他账号。"
      : text || (!owner ? "用 GitHub 登录后，专注记录、计划和设置会自动同步。"
        : connected ? "专注记录、计划和设置会自动同步。" : "正在开启自动同步…");
  }

  function subscribeToChanges() {
    if (!client) return;
    if (channel) void client.removeChannel(channel);
    channel = undefined;
    if (!owner || hasBindingConflict()) return;
    const filter = "owner_id=eq." + owner;
    const refresh = () => planSync(150);
    try {
      channel = client.channel("workspace:" + crypto.randomUUID());
      for (const table of ["focus_sync_entries", "focus_sync_preferences"]) {
        channel.on("postgres_changes", { event: "INSERT", schema: "public", table, filter }, refresh);
        channel.on("postgres_changes", { event: "UPDATE", schema: "public", table, filter }, refresh);
      }
      channel.subscribe(status => { if (status === "SUBSCRIBED") refresh(); });
    } catch {
      // Visibility, reconnect and periodic pulls also work without WebSocket access.
    }
  }

  function applySession(session: Session | null) {
    const next = session?.user.id;
    const changed = next !== owner;
    if (changed) text = "";
    owner = next;
    const profile = session?.user.user_metadata;
    displayName = owner ? String(profile?.user_name ?? profile?.preferred_username ?? session?.user.email ?? "GitHub") : "";
    store.refresh();
    if (changed) subscribeToChanges();
    render();
    planSync(0);
  }

  async function migrateFluxPlans(account: string) {
    const boards = await readFluxPlans();
    if (lifetime.signal.aborted || owner !== account) return;
    store.refresh();
    if (hasBindingConflict()) return;
    if (restoreFluxDetails(store.state, boards)) {
      if (!store.save()) throw new Error("浏览器无法保存计划数据。");
      window.dispatchEvent(new Event("focus-cloud-merged"));
    }
  }

  async function syncPreferences(account: string) {
    if (!client) return "";
    const binding = endpoint + "|" + account;
    const cached = JSON.parse(localStorage.getItem(preferencesCacheKey) ?? "null");
    const baseline = cached?.binding === binding ? readPreferences(cached.values) : null;
    const sent = capturePreferences(store.state, localStorage);
    const response = await client.rpc("focus_sync_settings", {
      changes: baseline ? changedPreferences(sent, baseline) : {},
      seed: baseline ? {} : sent,
    }).abortSignal(lifetime.signal);
    if (lifetime.signal.aborted || owner !== account) return "";
    if (response.error) {
      return response.error.code === "PGRST202" || response.error.code === "42883"
        ? "设置同步需要安装 Supabase 更新。"
        : "设置暂未同步，将自动重试。";
    }
    if (!response.data || typeof response.data !== "object" || Array.isArray(response.data)) {
      return "设置暂未同步，将自动重试。";
    }
    store.refresh();
    if (hasBindingConflict()) return "";
    const concurrent = changedPreferences(capturePreferences(store.state, localStorage), sent);
    const remote = readPreferences(response.data);
    const { focusChanged, fluxChanged } = applyPreferences(store.state, localStorage, { ...remote, ...concurrent });
    if (focusChanged && !store.save()) throw new Error("浏览器无法保存同步后的设置。");

    const values = capturePreferences(store.state, localStorage);
    for (const key of Object.keys(concurrent)) {
      if (key in remote) values[key] = remote[key];
      else delete values[key];
    }
    localStorage.setItem(preferencesCacheKey, JSON.stringify({ binding, values }));
    if (focusChanged) window.dispatchEvent(new Event("focus-cloud-merged"));
    if (fluxChanged) window.dispatchEvent(new Event(fluxPreferencesMerged));
    if (Object.keys(concurrent).length) resync = true;
    return "";
  }

  async function sync() {
    if (!client || !owner || turningOn || lifetime.signal.aborted) return;
    if (waiting) { resync = true; return; }
    store.refresh();
    if (hasBindingConflict()) { render(); return; }
    if (!navigator.onLine || !store.persistent) {
      text = navigator.onLine ? "浏览器拒绝本地存储，无法安全同步。" : "当前离线，记录暂存于本机。";
      render();
      return;
    }
    const account = owner;
    let more = false;
    let imported = false;
    waiting = true;
    resync = false;
    text = "正在同步…";
    render();
    try {
      const exchange = async () => {
        if (lifetime.signal.aborted || owner !== account) return;
        const baseline = currentCache();
        if (!baseline) await migrateFluxPlans(account);
        if (lifetime.signal.aborted || owner !== account) return;
        store.refresh();
        if (hasBindingConflict()) return;
        const binding = endpoint + "|" + account;
        const originalBinding = store.state.cloudBinding;
        const snapshot = captureCloudEntries(store.state);
        const changes = cloudChanges(snapshot, originalBinding === binding ? baseline?.entries ?? [] : []);
        const response = await client.rpc("focus_sync_exchange", { changes: changes.slice(0, batchSize) })
          .abortSignal(lifetime.signal);
        if (response.error || !validReply(response.data)) {
          throw new Error("同步失败，请检查 Supabase 的同步 SQL、网络和登录状态。");
        }
        if (lifetime.signal.aborted || owner !== account) return;
        store.refresh();
        if (store.state.cloudBinding !== originalBinding) {
          imported = true;
          more = true;
          return;
        }
        const pending = changes.slice(batchSize);
        const reply = response.data;
        const before = JSON.stringify(store.state);
        reconcileCloud(store.state, snapshot, pending, reply);
        store.state.cloudBinding = binding;
        if (JSON.stringify(store.state) !== before) {
          if (!store.save()) throw new Error("云端已回应，但浏览器无法保存同步结果。");
          window.dispatchEvent(new Event("focus-cloud-merged"));
        }
        const cache = { endpoint: endpoint!, owner: account, entries: reply.entries };
        localStorage.setItem(cacheKey, JSON.stringify(cache));
        imported = true;
        more = pending.length > 0;
        text = more ? "正在分批同步…" : reply.conflicts
          ? "已同步。其他设备先保存的冲突条目保留了云端版本。"
          : "已同步 · " + new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
        if (!more) {
          const settingsStatus = await syncPreferences(account).catch(() => "设置暂未同步，将自动重试。");
          if (settingsStatus && owner === account) text += " " + settingsStatus;
        }
      };
      if (navigator.locks) await navigator.locks.request(syncLock, { signal: lifetime.signal }, exchange);
      else await exchange();
    } catch (error) {
      if (!lifetime.signal.aborted) text = error instanceof Error ? error.message : "暂时无法同步。";
    } finally {
      waiting = false;
      if (!lifetime.signal.aborted) {
        render();
        if (resync || (imported && (more || (currentCache() && cloudChanges(captureCloudEntries(store.state), currentCache()!.entries).length)))) {
          planSync(more ? 0 : 450);
        }
      }
    }
  }

  function planSync(delay = 500) {
    if (!client || !owner || lifetime.signal.aborted) return;
    window.clearTimeout(scheduled);
    scheduled = window.setTimeout(() => void sync(), delay);
  }

  button.addEventListener("click", () => { render(); dialog.showModal(); }, options);
  login.addEventListener("click", async () => {
    if (!client) return;
    turningOn = true;
    text = "正在前往 GitHub 登录…";
    render();
    try {
      const path = location.pathname.startsWith("/todolist") ? "/todolist/" : "/focus/";
      const redirectTo = new URL(path, location.origin).href;
      const { error } = await client.auth.signInWithOAuth({ provider: "github", options: { redirectTo } });
      if (error) throw error;
    } catch {
      text = "暂时无法连接 GitHub。请检查 Supabase 的 GitHub 登录配置。";
      turningOn = false;
      render();
    }
  }, options);
  enable.addEventListener("click", () => void sync(), options);
  manual.addEventListener("click", () => void sync(), options);
  logout.addEventListener("click", async () => {
    if (!client) return;
    turningOn = true;
    render();
    try {
      const result = await client.auth.signOut({ scope: "local" });
      if (result.error) throw result.error;
      applySession(null);
    } catch {
      text = "退出登录失败，请重试。";
    } finally {
      turningOn = false;
      render();
    }
  }, options);

  window.addEventListener("focus-data-saved", () => planSync(), options);
  window.addEventListener(focusPreferencesSaved, () => planSync(150), options);
  window.addEventListener("online", () => planSync(0), options);
  window.addEventListener("storage", event => {
    if (event.key === storageKey || isFluxPreferenceStorage(event.key)) planSync();
    if (event.key === cacheKey) render();
  }, options);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) planSync(0);
  }, options);
  const interval = window.setInterval(() => {
    if (!document.hidden) planSync(0);
  }, 30_000);
  const auth = client?.auth.onAuthStateChange((_event, session) => {
    window.setTimeout(() => {
      if (!lifetime.signal.aborted) applySession(session);
    }, 0);
  });
  render();
  return () => {
    lifetime.abort();
    auth?.data.subscription.unsubscribe();
    if (channel) void client?.removeChannel(channel);
    window.clearTimeout(scheduled);
    window.clearInterval(interval);
  };
}

class BlogFocusCloud extends HTMLElement {
  private cleanup?: () => void;
  connectedCallback() { this.cleanup ??= connectCloud(this); }
  disconnectedCallback() { this.cleanup?.(); this.cleanup = undefined; }
}

customElements.define("blog-focus-cloud", BlogFocusCloud);
