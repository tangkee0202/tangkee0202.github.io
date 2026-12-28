import { startFlux } from "virtual:tangkee-flux-runtime";

/** Give the upstream workspace a document and a lifecycle scoped to its host. */
export function mountFluxWorkspace(host: HTMLElement, root: ShadowRoot, bridge: object, signal: AbortSignal) {
  const page = host.ownerDocument;
  const view = page.defaultView!;
  const timeouts = new Set<number>();
  const intervals = new Set<number>();
  const frames = new Set<number>();
  const fluxHost = {
    bridge,
    signal,
    themeRoot: page.documentElement,
    scrollToStart() {
      const header = page.getElementById("main-header");
      if (host.getBoundingClientRect().top < (header?.offsetHeight ?? 0)) {
        host.scrollIntoView({ block: "start", behavior: "instant" });
      }
    },
  };

  function listen(target: EventTarget) {
    return (type: string, listener: EventListener, options?: boolean | AddEventListenerOptions) => {
      target.addEventListener(type, listener, {
        ...(typeof options === "boolean" ? { capture: options } : options),
        signal,
      });
    };
  }

  function scopeListeners<T extends EventTarget>(target: T) {
    return new Proxy(target, {
      get(source, key) {
        if (key === "addEventListener") return listen(source);
        const value = Reflect.get(source, key, source);
        return typeof value === "function" ? value.bind(source) : value;
      },
    });
  }

  const windowState = new Map<PropertyKey, unknown>();
  const workspaceWindow = new Proxy(view, {
    get(source, key) {
      if (key === "matchMedia") return (query: string) => scopeListeners(view.matchMedia(query));
      if (key === "visualViewport") return view.visualViewport && scopeListeners(view.visualViewport);
      if (key === "addEventListener") return listen(source);
      if (windowState.has(key)) return windowState.get(key);
      const value = Reflect.get(source, key, source);
      return typeof value === "function" ? value.bind(source) : value;
    },
    set(_source, key, value) {
      windowState.set(key, value);
      return true;
    },
  });

  const workspaceDocument = {
    documentElement: root.querySelector<HTMLElement>(".flux-root")!,
    body: root.querySelector<HTMLElement>(".flux-body")!,
    get activeElement() { return root.activeElement; },
    getElementById: root.getElementById.bind(root),
    querySelector: root.querySelector.bind(root),
    querySelectorAll: root.querySelectorAll.bind(root),
    createElement: page.createElement.bind(page),
    addEventListener: listen(root),
    removeEventListener: root.removeEventListener.bind(root),
  };

  signal.addEventListener("abort", () => {
    for (const timeout of timeouts) view.clearTimeout(timeout);
    for (const interval of intervals) view.clearInterval(interval);
    for (const frame of frames) view.cancelAnimationFrame(frame);
  }, { once: true });

  const runtime = startFlux({
    window: workspaceWindow,
    document: workspaceDocument,
    fluxHost,
    setTimeout(callback: () => void, delay?: number) {
      if (signal.aborted) return 0;
      const id = view.setTimeout(() => {
        timeouts.delete(id);
        callback();
      }, delay);
      timeouts.add(id);
      return id;
    },
    clearTimeout(id: number) {
      view.clearTimeout(id);
      timeouts.delete(id);
    },
    setInterval(callback: () => void, delay?: number) {
      if (signal.aborted) return 0;
      const id = view.setInterval(callback, delay);
      intervals.add(id);
      return id;
    },
    clearInterval(id: number) {
      view.clearInterval(id);
      intervals.delete(id);
    },
    requestAnimationFrame(callback: FrameRequestCallback) {
      if (signal.aborted) return 0;
      const id = view.requestAnimationFrame(time => {
        frames.delete(id);
        callback(time);
      });
      frames.add(id);
      return id;
    },
  });
  Object.defineProperty(root, "fluxActions", { value: runtime.actions, configurable: true });
  return runtime;
}
