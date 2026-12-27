// No request subject, reply body, person name, or document name reaches the lock screen.
export const noticeCopy = {
  support_new: {title:'Yeni başvuru',body:'Değerlendirmenizi bekleyen yeni bir talep, öneri veya şikâyet var.',module:'Talep & Şikâyet'},
  support_reply: {title:'Başvurunuz cevaplandı',body:'Başvurunuza yönetim tarafından cevap verildi.',module:'Talep & Şikâyet'},
  announcement: {title:'Yeni duyuru',body:'Size yönelik yeni bir duyuru yayımlandı.',module:'Duyurular & Güncellemeler'},
  test: {title:'Test bildirimi',body:'E-GÖLKENT telefon bildirimleri çalışıyor.',module:null},
  digital_resource: {title:'Yeni dijital kaynak',body:'Erişim yetkiniz olan bir kaynak paylaşıldı.',module:'Dijital Kaynak Merkezi'}
}
export const isUuid = value => typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
export const eligibleStaff = profile => profile?.active===true && ['admin','super_admin','teacher','staff'].includes(profile.role)
export function isPushEndpoint(value){
 try{
  const u=new URL(value),h=u.hostname
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&u.pathname.length>1&&
   (h==='fcm.googleapis.com'||h==='updates.push.services.mozilla.com'||h==='push.apple.com'||h.endsWith('.push.apple.com')||/^[a-z0-9-]+\.notify\.windows\.com$/.test(h))
 }catch{return false}
}
export function makePushPayload(row){
 if(!isUuid(row.notice_id)||!isUuid(row.binding_id)||!Object.hasOwn(noticeCopy,row.kind))throw new Error('INVALID_NOTICE')
 const copy=noticeCopy[row.kind]
 return {id:row.notice_id,binding:row.binding_id,title:row.priority==='urgent'?'Acil · '+copy.title:copy.title,body:copy.body}
}
export function resultForError(error){
 const n=Number(error?.statusCode)
 if(n===404||n===410)return {outcome:'gone',code:'provider_'+n}
 if(n===429||n>=500||!n)return {outcome:'retry',code:n?'provider_'+n:'network'}
 return {outcome:'failed',code:'provider_'+n}
}
