import { readFileSync } from "node:fs";
import { join } from "node:path";

const layoutId = "virtual:tangkee-flux-layout";
const runtimeId = "virtual:tangkee-flux-runtime";
const scripts = ["i18n", "blog-embed", "storage", "notes", "calendar", "boards", "help", "app"];

function scopeHandlers(source, handlers) {
  // The upstream event attributes call named workspace functions. Keep those
  // references on this workspace's root so other blog pages get no globals.
  return source.replace(/\b(on[a-z]+=")([A-Za-z_$][\w$]*)\(/g, (_, attribute, name) => {
    handlers.add(name);
    return attribute + "this.getRootNode().fluxActions." + name + "(";
  });
}

function scopeStyles(source) {
  return source.replace(/(^|[\s,{(])(:root|html|body)(?=[\s:.#,[>{)])/gm, (_, before, selector) => {
    return before + (selector === "body" ? ".flux-body" : ".flux-root");
  });
}

export function fluxWorkspace() {
  let publicRoot;
  let themeFile;
  return {
    name: "tangkee-flux-workspace",
    configResolved(config) {
      publicRoot = join(config.publicDir, "flux-todo");
      themeFile = join(config.root, "src/styles/flux-native.css");
    },
    resolveId(id) {
      if (id === layoutId || id === runtimeId) return "\0" + id;
    },
    load(id) {
      if (id !== "\0" + layoutId && id !== "\0" + runtimeId) return;
      const read = path => {
        this.addWatchFile(path);
        return readFileSync(path, "utf8");
      };
      const standalone = read(join(publicRoot, "workspace.html"));
      const body = standalone.match(/<body>([\s\S]*)<\/body>/i)?.[1];
      if (!body) throw new Error("Flux Todo workspace is missing its body.");
      const handlers = new Set();
      const markup = scopeHandlers(
        body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ""),
        handlers
      ).replace("Flux — Deine ToDo App", "TodoList");
      if (id === "\0" + layoutId) {
        const upstream = ["styles.css", "blog.css"].map(file => read(join(publicRoot, file))).join("\n");
        const styles = scopeStyles(upstream) + "\n" + read(themeFile);
        const tabs = markup.match(/<nav class="tab-bar" id="tab-bar"[^>]*>[\s\S]*?<\/nav>/)?.[0];
        if (!tabs) throw new Error("Flux Todo workspace is missing its navigation.");
        return "export default " + JSON.stringify(
          '<style>' + styles + '</style><div class="flux-root blog-embedded" lang="zh-CN">' +
          '<div class="flux-body">' + tabs + '<slot name="heading"></slot>' +
          markup.replace(tabs, "") + '</div></div>'
        );
      }
      const sources = scripts.map(file => scopeHandlers(read(join(publicRoot, "js", file + ".js")), handlers));
      return [
        "export function startFlux(context) {",
        "const { document, window, fluxHost, setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame } = context;",
        ...sources,
        "return { actions: { " + [...handlers].join(", ") + " }, ready: fluxBoot, reload: reloadBlogTasks, applyTheme: applyDark, applyPreferences: applyBlogPreferences };",
        "}",
      ].join("\n");
    },
  };
}
