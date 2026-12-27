const RECORD='eg-notification-device-v1'
const KEY=process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
export function pushSupport(){
 if(typeof window==='undefined')return 'loading'
 if(!window.isSecureContext||!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window)){
  if(/iPhone|iPad|iPod/i.test(navigator.userAgent)&&!navigator.standalone)return 'ios_install'
  return 'unsupported'
 }
 if(Notification.permission==='denied')return 'blocked'
 if(!KEY)return 'unconfigured'
 return 'supported'
}
function readRecord(){try{return JSON.parse(localStorage.getItem(RECORD)||'null')}catch{return null}}
function keyBytes(s){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0))}
function signal(worker,type,binding){
 return new Promise((resolve,reject)=>{
  if(!worker)return reject(new Error('Bildirim servisi hazır değil.'))
  const c=new MessageChannel(),timer=setTimeout(()=>{c.port1.close();reject(new Error('Bildirim servisi yanıt vermedi.'))},5000)
  c.port1.onmessage=e=>{clearTimeout(timer);c.port1.close();e.data?.ok?resolve():reject(new Error('Cihaz bağlantısı kaydedilemedi.'))}
  worker.postMessage({type,binding},[c.port2])
 })
}
async function registration(){return 'serviceWorker' in navigator?await navigator.serviceWorker.getRegistration('/'):null}
let lastWorkerUpdate=0
async function refreshWorker(reg,force=false){
 if(!reg?.active?.scriptURL?.endsWith('/notification-worker.js'))return
 const now=Date.now()
 if(!force&&now-lastWorkerUpdate<60000)return
 lastWorkerUpdate=now
 // Keep the existing subscription and device binding when the worker script changes.
 await reg.update().catch(()=>{})
}
export async function clearDevice(supabase,userId){
 if(typeof window==='undefined')return
 const old=readRecord(),reg=await registration().catch(()=>null)
 // First mute this browser, even if the server is temporarily offline.
 let localError=false
 if(reg?.active)try{await signal(reg.active,'EG_CLEAR')}catch{localError=true}
 if(reg){try{const sub=await reg.pushManager?.getSubscription();if(sub&&!await sub.unsubscribe())localError=true}catch{localError=true}}
 if(old?.binding&&old.user===userId){
  const {error}=await supabase.rpc('notification_unregister_device',{p_binding:old.binding})
  if(error&&localError)throw new Error('Cihaz bağlantısı kaldırılamadı. Lütfen tekrar deneyiniz.')
 }else if(localError)throw new Error('Cihaz bildirimleri kapatılamadı.')
 localStorage.removeItem(RECORD)
}
export async function currentDevice(supabase,userId){
 const old=readRecord()
 if(old&&old.user!==userId){await clearDevice(supabase,userId);return false}
 if(pushSupport()!=='supported'||!old?.binding)return false
 const reg=await registration();await refreshWorker(reg)
 const sub=await reg?.pushManager.getSubscription()
 if(!sub)return false
 const {data,error}=await supabase.rpc('notification_device_status',{p_binding:old.binding})
 if(error)return false
 if(!data){await clearDevice(supabase,userId);return false}
 return true
}
export async function enableDevice(supabase,userId){
 if(pushSupport()!=='supported')throw new Error('Bu cihazda bildirim etkinleştirilemiyor.')
 // iOS requires the permission request to begin directly from the user's tap.
 const permission=await Notification.requestPermission()
 if(permission!=='granted')throw new Error('Bildirim izni verilmedi.')
 const existing=readRecord()
 if(existing&&existing.user!==userId)await clearDevice(supabase,userId)
 await navigator.serviceWorker.register('/notification-worker.js',{scope:'/'})
 const reg=await navigator.serviceWorker.ready
 const sub=await reg.pushManager.getSubscription()||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(KEY)})
 const serialized=sub.toJSON(),binding=crypto.randomUUID()
 try{
  await signal(reg.active,'EG_BIND',binding)
  const {error}=await supabase.rpc('notification_register_device',{p_endpoint:serialized.endpoint,p_p256dh:serialized.keys?.p256dh,p_auth:serialized.keys?.auth,p_binding:binding})
  if(error)throw new Error('Cihaz sunucuya kaydedilemedi.')
  localStorage.setItem(RECORD,JSON.stringify({user:userId,binding}))
 }catch(e){await signal(reg.active,'EG_CLEAR').catch(()=>{});await sub.unsubscribe().catch(()=>{});throw e}
 return true
}

export async function sendDeviceTest(supabase,userId){
 const record=readRecord()
 if(!record?.binding||record.user!==userId)throw new Error('Önce bu cihazda bildirimleri etkinleştirin.')
 await refreshWorker(await registration().catch(()=>null),true)
 const {data,error}=await supabase.rpc('notification_send_test',{p_binding:record.binding})
 if(error)throw new Error(error.code==='22023'?'Yeni bir test için bir dakika bekleyiniz.':'Test bildirimi sıraya alınamadı.')
 return data
}
