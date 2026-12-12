/* HenCare Service Worker — nhận thông báo đẩy kể cả khi app đang đóng */

self.addEventListener('push', function(e){
  var data = { title: 'HenCare', body: '' };
  try { data = e.data.json(); }
  catch(err){ if(e.data) data.body = e.data.text(); }
  e.waitUntil(self.registration.showNotification(data.title || 'HenCare', {
    body: data.body || '',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: data.tag || 'hencare-reminder',
    data: { url: data.url || './' }
  }));
});

self.addEventListener('notificationclick', function(e){
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list){
    for(var i=0;i<list.length;i++){
      if('focus' in list[i]) return list[i].focus();
    }
    return clients.openWindow(e.notification.data && e.notification.data.url ? e.notification.data.url : './');
  }));
});
