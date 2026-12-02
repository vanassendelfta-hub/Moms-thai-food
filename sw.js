/* Mom's Thai Food: ontvangt pushmeldingen voor het beheer en het bezorgportaal en toont ze op het apparaat.
   Bewust zonder cache of offline-functies: de site zelf blijft werken zoals altijd. */
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));

self.addEventListener('push',e=>{
 let m={};
 try{m=e.data?e.data.json():{};}catch{try{m={body:e.data.text()};}catch{}}
 const icoon=new URL('icon-192.png',self.registration.scope).href;
 /* Elke push moet een zichtbare melding geven; anders trekt iOS de toestemming in. */
 e.waitUntil(self.registration.showNotification(m.title||'Mom’s Thai Food',{
  body:m.body||'',tag:m.tag||undefined,renotify:!!m.tag,icon:icoon,badge:icoon,
  data:{pad:m.pad==='bezorger'?'bezorger':'admin'}
 }));
});

self.addEventListener('notificationclick',e=>{
 e.notification.close();
 const doel=new URL(e.notification.data?.pad||'admin',self.registration.scope).href;
 e.waitUntil((async()=>{
  const open=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const zelfde=open.find(c=>c.url.split(/[?#]/)[0]===doel);
  if(zelfde)return zelfde.focus();
  return self.clients.openWindow(doel);
 })());
});
