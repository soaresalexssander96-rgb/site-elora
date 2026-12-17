// Service worker da Elora: só recebe notificações (não guarda páginas em cache).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { texto: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Elora Parfums', {
    body: d.texto || '',
    icon: '/icone-192.png',
    badge: '/icone-badge.png',
    tag: d.tag || 'elora',
    renotify: true,
    data: { url: d.url || '/?crediario=1' }
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((janelas) => {
    for (const j of janelas) {
      if (j.url.startsWith(self.location.origin) && 'focus' in j) { j.navigate(url).catch(() => {}); return j.focus(); }
    }
    return self.clients.openWindow(url);
  }));
});
