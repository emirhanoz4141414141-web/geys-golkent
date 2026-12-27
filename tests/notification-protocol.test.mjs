import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {eligibleStaff,isPushEndpoint,makePushPayload,resultForError} from '../app/lib/notificationProtocol.mjs'
const id='00000000-0000-4000-8000-000000000001'
test('only active staff roles are eligible; parents and unknown roles fail closed',()=>{
 for(const role of ['admin','super_admin','teacher','staff'])assert.equal(eligibleStaff({role,active:true}),true)
 for(const profile of [null,{}, {role:'parent',active:true},{role:'teacher',active:false},{role:'guest',active:true}])assert.equal(eligibleStaff(profile),false)
})
test('endpoint validation prevents arbitrary host requests',()=>{
 for(const url of ['https://fcm.googleapis.com/fcm/send/test','https://updates.push.services.mozilla.com/wpush/v2/test','https://web.push.apple.com/test'])assert.equal(isPushEndpoint(url),true,url)
 for(const url of ['http://fcm.googleapis.com/a','https://fcm.googleapis.com.evil.test/a','https://127.0.0.1/a','https://169.254.169.254/a','https://fcm.googleapis.com@evil.test/a','https://a.push.apple.com:99/a','https://foo:bar@fcm.googleapis.com/a'])assert.equal(isPushEndpoint(url),false,url)
})
test('push payload cannot disclose personal, reply, student, or document details',()=>{
 for(const kind of ['support_new','support_reply','announcement','digital_resource','test']){
  const payload=makePushPayload({notice_id:id,binding_id:id,kind,priority:'urgent',description:'PRIVATE_DESCRIPTION',body:'PRIVATE_BODY',target_id:'PRIVATE_TARGET',recipient:'PRIVATE_RECIPIENT',endpoint:'PRIVATE_ENDPOINT'})
  assert.deepEqual(Object.keys(payload).sort(),['binding','body','id','title'])
  assert.ok(!JSON.stringify(payload).includes('PRIVATE'))
 }
 assert.throws(()=>makePushPayload({notice_id:id,binding_id:id,kind:'parent'}))
})
test('retry, gone and permanent delivery errors are classified correctly',()=>{
 for(const code of [404,410])assert.equal(resultForError({statusCode:code}).outcome,'gone')
 for(const code of [429,500,503,undefined])assert.equal(resultForError({statusCode:code}).outcome,'retry')
 for(const code of [400,401,403])assert.equal(resultForError({statusCode:code}).outcome,'failed')
})

test('actual push worker requests sound/vibration without displaying wrong-device notifications',async()=>{
 const handlers={}, shown=[]
 const binding='00000000-0000-4000-8000-000000000002'
 const fakeDb={
  transaction(){
   const tx={objectStore(){return {get(){queueMicrotask(()=>tx.oncomplete());return {result:binding}}}}}
   return tx
  },close(){}
 }
 const indexedDB={open(){const req={result:fakeDb};queueMicrotask(()=>req.onsuccess());return req}}
 const self={addEventListener(name,fn){handlers[name]=fn},registration:{async showNotification(title,options){shown.push({title,options})}}}
 runInNewContext(readFileSync(new URL('../public/notification-worker.js',import.meta.url),'utf8'),{self,indexedDB,URL})
 async function push(body){
  let done
  handlers.push({data:{json:()=>body},waitUntil(p){done=p}})
  await done
 }
 await push({id,binding,title:'Test bildirimi',body:'Bildirim çalışıyor'})
 assert.equal(shown.length,1)
 assert.equal(shown[0].options.silent,false)
 assert.deepEqual(Array.from(shown[0].options.vibrate),[180,90,180])
 assert.equal(shown[0].options.renotify,false)
 await push({id,binding:id,title:'Wrong device',body:'DO NOT SHOW'})
 assert.equal(shown.length,1)
})
