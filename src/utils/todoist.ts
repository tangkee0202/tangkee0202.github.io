import type { TodoistItem, TodoistTaskLink } from "./todoist-task";

const site = "https://tangkee0202.github.io";
const clientId = site + "/todoist-client.json";
const callbackUrl = site + "/focus/todoist-callback/";
const tokenUrl = "https://api.todoist.com/oauth/access_token";
const apiOrigin = "https://api.todoist.com";
const grantKey = "tangkee:todoist:grant";
const oauthKey = "tangkee:todoist:authorization";
const resultKey = "tangkee:todoist:return";
const writeScope = "data:read_write";

type Grant = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scopes: string[];
  accountId: string;
};

type Authorization = { state: string; verifier: string; createdAt: number };
type AuthorizationResult = "connected" | "denied" | "failed";

let refreshRequest: Promise<Grant> | undefined;

function readGrant(): Grant | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(grantKey) ?? "null"
    ) as Grant | null;
    return value &&
      typeof value.accessToken === "string" &&
      typeof value.accountId === "string" &&
      Number.isFinite(value.expiresAt) &&
      Array.isArray(value.scopes)
      ? value
      : null;
  } catch {
    return null;
  }
}

export function todoistAccount() {
  const grant = readGrant();
  return grant
    ? { id: grant.accountId, canWrite: grant.scopes.includes(writeScope) }
    : null;
}

export function disconnectTodoist() {
  sessionStorage.removeItem(grantKey);
}

export function takeTodoistReturn(): AuthorizationResult | null {
  try {
    const result = sessionStorage.getItem(resultKey);
    sessionStorage.removeItem(resultKey);
    return result === "connected" || result === "denied" || result === "failed"
      ? result
      : null;
  } catch {
    return null;
  }
}

function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function authorizeTodoist() {
  if (window.location.origin !== site) {
    throw new Error("请在发布后的博客页面连接 Todoist。");
  }

  const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier)
  );
  sessionStorage.setItem(
    oauthKey,
    JSON.stringify({ state, verifier, createdAt: Date.now() })
  );

  const url = new URL("https://app.todoist.com/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl,
    response_type: "code",
    scope: writeScope,
    state,
    code_challenge: base64Url(new Uint8Array(hash)),
    code_challenge_method: "S256",
  }).toString();
  window.location.assign(url.href);
}

async function exchangeToken(fields: Record<string, string>, previous?: Grant) {
  const response = await fetch(tokenUrl, {
    method: "POST",
    body: new URLSearchParams({ client_id: clientId, ...fields }),
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
  });
  if (!response.ok) throw new Error("Todoist 授权已失效，请重新连接。");
  const data = (await response.json()) as Record<string, unknown>;
  if (typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("Todoist 未返回可用的授权，请重新连接。");
  }

  const lifetime =
    typeof data.expires_in === "number" && data.expires_in > 0
      ? data.expires_in * 1000
      : 60 * 60_000;
  const grant: Grant = {
    accessToken: data.access_token,
    refreshToken:
      typeof data.refresh_token === "string"
        ? data.refresh_token
        : (previous?.refreshToken ?? null),
    expiresAt: Date.now() + lifetime,
    scopes:
      typeof data.scope === "string"
        ? data.scope.split(/[\s,]+/).filter(Boolean)
        : (previous?.scopes ?? []),
    accountId: previous?.accountId ?? "",
  };
  return grant;
}

function callApi(path: string, token: string, request: RequestInit = {}) {
  return fetch(apiOrigin + path, {
    ...request,
    headers: { Authorization: "Bearer " + token },
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
  });
}

function fetchSync(token: string, cursor: string, types: string[]) {
  return callApi("/api/v1/sync", token, {
    method: "POST",
    body: new URLSearchParams({
      sync_token: cursor,
      resource_types: JSON.stringify(types),
    }),
  });
}

export async function finishTodoistAuthorization() {
  const url = new URL(window.location.href);
  window.history.replaceState(window.history.state, "", url.pathname);
  let result: AuthorizationResult = "failed";

  try {
    const pending = JSON.parse(
      sessionStorage.getItem(oauthKey) ?? "null"
    ) as Authorization | null;
    sessionStorage.removeItem(oauthKey);
    const code = url.searchParams.get("code");
    const age = pending ? Date.now() - pending.createdAt : -1;
    if (
      pending &&
      url.searchParams.get("state") === pending.state &&
      age >= 0 &&
      age < 10 * 60_000
    ) {
      if (url.searchParams.get("error") === "access_denied") {
        result = "denied";
      } else if (code) {
        const grant = await exchangeToken({
          grant_type: "authorization_code",
          redirect_uri: callbackUrl,
          code,
          code_verifier: pending.verifier,
        });
        const response = await fetchSync(grant.accessToken, "*", ["user"]);
        if (!response.ok) throw new Error("无法确认 Todoist 帐号。");
        const data = (await response.json()) as { user?: { id?: unknown } };
        const id = data.user?.id;
        if ((typeof id !== "string" && typeof id !== "number") || !String(id)) {
          throw new Error("无法确认 Todoist 帐号。");
        }
        grant.accountId = String(id);
        sessionStorage.setItem(grantKey, JSON.stringify(grant));
        result = "connected";
      }
    }
  } catch {
    result = "failed";
  }

  sessionStorage.setItem(resultKey, result);
  window.location.replace("/focus/");
}

async function getCurrentGrant() {
  const grant = readGrant();
  if (!grant) throw new Error("请先连接 Todoist。");
  if (grant.expiresAt > Date.now() + 30_000) return grant;
  if (!grant.refreshToken) {
    disconnectTodoist();
    throw new Error("Todoist 授权已失效，请重新连接。");
  }

  refreshRequest ??= exchangeToken(
    {
      grant_type: "refresh_token",
      refresh_token: grant.refreshToken,
    },
    grant
  )
    .then(next => {
      const current = readGrant();
      if (
        !current ||
        current.accountId !== grant.accountId ||
        current.accessToken !== grant.accessToken
      ) {
        throw new Error("Todoist 连接已变更，请重试。");
      }
      sessionStorage.setItem(grantKey, JSON.stringify(next));
      return next;
    })
    .finally(() => {
      refreshRequest = undefined;
    });
  return refreshRequest;
}

function requireOk(response: Response, fallback: string) {
  if (response.ok) return;
  if (response.status === 401)
    throw new Error("Todoist 授权已失效，请重新连接。");
  if (response.status === 403) throw new Error("Todoist 未授予这项任务权限。");
  if (response.status === 429)
    throw new Error("Todoist 请求过多，请稍后再试。");
  throw new Error(fallback);
}

function readItem(value: unknown): TodoistItem | null {
  if (!value || typeof value !== "object") return null;
  const task = value as Record<string, unknown>;
  if (typeof task.id !== "string" || !task.id) return null;
  const due = task.due as
    | { date?: unknown; is_recurring?: unknown }
    | null
    | undefined;
  const date =
    typeof due?.date === "string"
      ? /^\d{4}-\d{2}-\d{2}/.exec(due.date)?.[0]
      : undefined;
  return {
    id: task.id,
    title: typeof task.content === "string" ? task.content.trim() : "",
    notes: typeof task.description === "string" ? task.description : "",
    dueDate: date ?? null,
    recurring: due?.is_recurring === true,
    done: task.checked === true,
    deleted: task.is_deleted === true,
  };
}

export async function syncTodoistItems(cursor: string) {
  const grant = await getCurrentGrant();
  let response = await fetchSync(grant.accessToken, cursor, ["items"]);
  if (response.status === 400 && cursor !== "*") {
    response = await fetchSync(grant.accessToken, "*", ["items"]);
  }
  requireOk(response, "暂时无法读取 Todoist 任务。");
  const data = (await response.json()) as {
    items?: unknown;
    sync_token?: unknown;
  };
  if (
    (data.items !== undefined && !Array.isArray(data.items)) ||
    typeof data.sync_token !== "string" ||
    !data.sync_token
  ) {
    throw new Error("Todoist 返回的任务数据不完整。");
  }
  return {
    accountId: grant.accountId,
    cursor: data.sync_token,
    items: (Array.isArray(data.items) ? data.items : []).flatMap(value => {
      const item = readItem(value);
      return item ? [item] : [];
    }),
  };
}

export async function updateTodoistCompletion(
  link: TodoistTaskLink,
  done: boolean
) {
  const account = todoistAccount();
  if (account?.id !== link.accountId) {
    throw new Error("请连接导入这项任务时使用的 Todoist 帐号。");
  }
  if (!account.canWrite)
    throw new Error("当前连接是只读授权，请用读写权限重新连接。");

  const grant = await getCurrentGrant();
  if (grant.accountId !== link.accountId)
    throw new Error("Todoist 连接已变更，请重试。");
  const path = "/api/v1/tasks/" + encodeURIComponent(link.id);
  const response = await callApi(
    path + (done ? "/close" : "/reopen"),
    grant.accessToken,
    {
      method: "POST",
    }
  );
  requireOk(response, "Todoist 未确认修改，可以刷新同步后重试。");

  if (!link.recurring || !done) return { done, next: null, recurring: false };
  // Closing a recurring task advances its due date while leaving it active.
  try {
    const current = await callApi(path, grant.accessToken);
    const next = current.ok ? readItem(await current.json()) : null;
    return { done: false, next, recurring: true };
  } catch {
    return { done: false, next: null, recurring: true };
  }
}
