// Push-only worker: deliberately no fetch handler or caching of institutional data.
const DB='eg-notifications-v1'
function state(mode,fn){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(DB,1)
  req.onupgradeneeded=()=>req.result.createObjectStore('state')
  req.onerror=()=>reject(req.error)
  req.onsuccess=()=>{
   const db=req.result,tx=db.transaction('state',mode),store=tx.objectStore('state'),op=fn(store)
   tx.oncomplete=()=>{db.close();resolve(op.result)}
   tx.onerror=()=>{db.close();reject(tx.error)}
  }
 })
}
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('message',event=>{
 const m=event.data||{}
 if(m.type!=='EG_BIND'&&m.type!=='EG_CLEAR')return
 event.waitUntil((async()=>{
  try{
   if(m.type==='EG_BIND'&&uuid(m.binding)){
    await state('readwrite',s=>s.put(m.binding,'binding'))
   }else if(m.type==='EG_CLEAR'){
    await state('readwrite',s=>s.delete('binding'))
    for(const n of await self.registration.getNotifications())n.close()
   }else throw new Error('Invalid binding')
   event.ports[0]?.postMessage({ok:true})
  }catch{event.ports[0]?.postMessage({ok:false})}
 })())
})
self.addEventListener('push',event=>{
 event.waitUntil((async()=>{
  let p;try{p=event.data?.json()}catch{return}
  if(!p||!uuid(p.id)||!uuid(p.binding)||typeof p.title!=='string'||typeof p.body!=='string')return
  const binding=await state('readonly',s=>s.get('binding')).catch(()=>null)
  if(binding!==p.binding)return
  await self.registration.showNotification(p.title.slice(0,80),{body:p.body.slice(0,180),
   icon:'/icons/e-golkent-192.webp',badge:'/icons/e-golkent-192.webp',tag:'eg-'+p.id,
   // Ask the OS for an audible, tactile alert; Android/iOS still respect device settings.
   silent:false,vibrate:[180,90,180],renotify:false,data:{notice:p.id}})
 })())
})
self.addEventListener('notificationclick',event=>{
 event.notification.close()
 if(!uuid(event.notification.data?.notice))return
 const url=new URL('/?notice='+encodeURIComponent(event.notification.data.notice),self.location.origin)
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true})
  for(const client of windows){
   if(new URL(client.url).origin===url.origin){
    await client.navigate(url.href);await client.focus();return
   }
  }
  await self.clients.openWindow(url.href)
 })())
})
