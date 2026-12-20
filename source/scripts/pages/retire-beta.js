// Only a previously installed beta will request this script. No fetch handler.
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const scope = self.registration.scope;
      const prefix = scope.endsWith("/mobile/")
        ? "apex-lab:"
        : /\/(telemetry|reports)\/$/.test(scope)
          ? "apex-browser:"
          : "apex-home:";
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith(prefix + scope + ":"))
          .map((name) => caches.delete(name)),
      );
      await self.registration.unregister();
    })(),
  );
});
