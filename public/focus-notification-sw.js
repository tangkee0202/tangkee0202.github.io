self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("notificationclick", event => {
  if (!event.notification.tag.startsWith("tangkee-focus-")) return;
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(windows => {
      const focus = windows.find(client => new URL(client.url).pathname === "/focus/");
      return focus ? focus.focus() : self.clients.openWindow("/focus/");
    })
  );
});
