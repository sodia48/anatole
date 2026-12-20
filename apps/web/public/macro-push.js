/* global self */
self.addEventListener("push", event => {
  const fr = self.navigator.language.startsWith("fr");
  event.waitUntil(self.registration.showNotification("Anatole", {
    body: fr ? "Nouvel avis dans votre compte." : "New notification in your account.",
    tag: "anatole-macro",
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/canada/observatoire?view=alerts"));
});
