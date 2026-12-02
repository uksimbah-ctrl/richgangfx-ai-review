self.addEventListener("push", (event) => {
  let data = {
    title: "RICHGANGFX AI",
    body: "A setup was confirmed. Analysis only — not an order.",
    tag: "desk",
  };
  try {
    const parsed = event.data ? event.data.json() : null;
    if (parsed && typeof parsed === "object") {
      if (typeof parsed.title === "string") data.title = parsed.title.slice(0, 80);
      if (typeof parsed.body === "string") data.body = parsed.body.slice(0, 280);
      if (typeof parsed.tag === "string") data.tag = parsed.tag.slice(0, 160);
    }
  } catch {
    /* keep the fallback copy */
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      icon: "/__grok/icon-180.png",
      data: { url: "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const win of windows) {
        if ("focus" in win) return win.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow("/");
    }),
  );
});
