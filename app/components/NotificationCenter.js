'use client'
import {useCallback,useEffect,useRef,useState} from 'react'
import {Bell,BellRing,BellOff,CheckCheck,ChevronRight,Clock,FileText,Mail,Megaphone,ShieldCheck,X} from 'lucide-react'
import {eligibleStaff,isUuid,noticeCopy} from '../lib/notificationProtocol.mjs'
import {clearDevice,currentDevice,enableDevice,pushSupport,sendDeviceTest} from '../lib/notificationClient'
import styles from './NotificationCenter.module.css'

const icons={support_new:Mail,support_reply:Mail,announcement:Megaphone,digital_resource:FileText,test:BellRing}
const labels={normal:'',important:'Önemli',urgent:'Acil'}
const defaultMessages={ios_install:'iPhone/iPad: Safari’den Paylaş → Ana Ekrana Ekle. Uygulamayı ana ekrandan açtıktan sonra bildirimleri etkinleştirin.',unsupported:'Bu tarayıcı telefon bildirimlerini desteklemiyor. Bildirim merkezini kullanabilirsiniz.',blocked:'Telefon bildirimleri engellenmiş. Tarayıcı veya telefon ayarlarından izin verin.',unconfigured:'Telefon bildirimleri henüz etkinleştirilmedi. Bildirim merkezi kullanılabilir.'}
export default function NotificationCenter({supabase,profile,onNavigate}){
 const allowed=eligibleStaff(profile)
 const [open,setOpen]=useState(false),[rows,setRows]=useState([]),[unread,setUnread]=useState(0),[busy,setBusy]=useState(false),[status,setStatus]=useState('loading'),[enabled,setEnabled]=useState(false),[error,setError]=useState(''),[loadError,setLoadError]=useState(false),[filter,setFilter]=useState('all'),[page,setPage]=useState(0),[more,setMore]=useState(false)
 const [audit,setAudit]=useState(null),[testMessage,setTestMessage]=useState(''),[testing,setTesting]=useState(false)
 const trigger=useRef(null),dialog=useRef(null),sequence=useRef(0),lastNotice=useRef(''),navigateRef=useRef(onNavigate)
 navigateRef.current=onNavigate
 const refresh=useCallback(async()=>{
  if(!allowed)return
  const token=++sequence.current
  let q=supabase.from('notification_inbox').select('*').eq('recipient_id',profile.id)
  if(filter==='unread')q=q.is('read_at',null)
  const [list,count]=await Promise.all([q.order('created_at',{ascending:false}).range(0,(page+1)*30),
   supabase.from('notification_inbox').select('id',{count:'exact',head:true}).eq('recipient_id',profile.id).is('read_at',null)])
  if(token!==sequence.current)return
  if(list.error||count.error){setLoadError(true);return}
  setLoadError(false);setRows((list.data||[]).slice(0,(page+1)*30));setMore((list.data||[]).length>(page+1)*30);setUnread(count.count||0)
 },[supabase,allowed,profile?.id,filter,page])
 useEffect(()=>{
  if(!allowed)return
  refresh();const timer=setInterval(()=>{if(document.visibilityState==='visible')refresh()},15000)
  const focus=()=>{refresh();setStatus(pushSupport());currentDevice(supabase,profile.id).then(setEnabled).catch(()=>setEnabled(false))}
  focus()
  window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus)
  return()=>{++sequence.current;clearInterval(timer);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus)}
 },[refresh,supabase,allowed,profile?.id])
 const mark=useCallback(async id=>{
  let query=supabase.from('notification_inbox').update({read_at:new Date().toISOString()}).eq('recipient_id',profile.id).is('read_at',null)
  if(id)query=query.eq('id',id)
  const {error:e}=await query
  if(e){setError('Okundu durumu kaydedilemedi.');return false}
  await refresh();return true
 },[supabase,profile?.id,refresh])
 const go=useCallback(async row=>{
  if(!row||row.recipient_id!==profile?.id||!Object.hasOwn(noticeCopy,row.kind))return
  if(row.kind==='test'){setOpen(true);await mark(row.id);return}
  if(navigateRef.current(row)===false){setError('Bu kayda artık erişim yetkiniz bulunmuyor.');return}
  await mark(row.id);setOpen(false)
 },[profile?.id,mark])
 useEffect(()=>{
  if(!allowed)return
  const url=new URL(window.location.href),id=url.searchParams.get('notice')
  if(!isUuid(id)||lastNotice.current===id)return
  // The opaque URL has no authority. Resolve only the caller's current RLS-visible inbox.
  lastNotice.current=id
  let live=true
  supabase.from('notification_inbox').select('*').eq('id',id).eq('recipient_id',profile.id).maybeSingle().then(({data,error:e})=>{
   if(!live)return
   if(e||!data){setOpen(true);setError('Bildirim bulunamadı veya erişim yetkiniz yok.')}
   else go(data)
   const current=new URL(window.location.href);current.searchParams.delete('notice');window.history.replaceState({},'',current)
  })
  return()=>{live=false;lastNotice.current=''}
 },[allowed,supabase,profile?.id,go])
 useEffect(()=>{
  if(!open)return
  if(profile?.role==='super_admin')supabase.rpc('notification_delivery_stats').then(({data})=>setAudit(data||null))
  dialog.current?.focus()
  function escape(e){
   if(e.key==='Escape'){setOpen(false);trigger.current?.focus();return}
   if(e.key==='Tab'){
    const nodes=[...dialog.current?.querySelectorAll('button:not([disabled]),[tabindex="0"]')||[]],first=nodes[0],last=nodes.at(-1)
    if(!first)return
    if(e.shiftKey&&(document.activeElement===first||document.activeElement===dialog.current)){e.preventDefault();last.focus()}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
   }
  }
  document.addEventListener('keydown',escape);return()=>document.removeEventListener('keydown',escape)
 },[open])
 async function toggle(){
  if(busy)return;setBusy(true);setError('')
  try{if(enabled){await clearDevice(supabase,profile.id);setEnabled(false)}else setEnabled(await enableDevice(supabase,profile.id))}
  catch(e){setError(e.message||'Bildirim ayarı yapılamadı.')}
  finally{setStatus(pushSupport());setBusy(false)}
 }
 async function testDevice(){
  if(testing||!enabled)return
  setTesting(true);setTestMessage('');setError('')
  try{await sendDeviceTest(supabase,profile.id);setTestMessage('Test bildirimi sıraya alındı. Ekranınızı kilitleyerek yaklaşık bir dakika bekleyin.');await refresh()}
  catch(e){setError(e.message)}
  finally{setTesting(false)}
 }
 if(!allowed)return null
 return <div className={styles.root}>
  <button type="button" ref={trigger} className={styles.bell} aria-label={unread?'Bildirimler, '+unread+' okunmamış':'Bildirimler'} aria-haspopup="dialog" aria-expanded={open} onClick={()=>{setOpen(x=>!x);refresh()}}>
   <Bell size={22} aria-hidden="true"/>{unread>0&&<span className={styles.badge}>{unread>99?'99+':unread}</span>}
  </button>
  {open&&<><button className={styles.backdrop} type="button" aria-label="Bildirim merkezini kapat" onClick={()=>{setOpen(false);trigger.current?.focus()}}/>
   <section className={styles.panel} ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Bildirim merkezi">
    <div className={styles.heading}><div className={styles.headingIcon}><BellRing size={22}/></div><div><h2>Bildirim Merkezi</h2><p>{unread>0?unread+' okunmamış bildirim':'Tüm bildirimleriniz'}</p></div><button type="button" aria-label="Kapat" className={styles.close} onClick={()=>{setOpen(false);trigger.current?.focus()}}><X size={22}/></button></div>
    <div className={styles.device}>
     <div className={styles.deviceIcon}>{enabled?<BellRing size={21}/>:<BellOff size={21}/>}</div>
     <div><strong>{enabled?'Telefon bildirimleri açık':'Telefon bildirimleri'}</strong><p>{enabled?'Bu cihazda bildirim alırsınız. Ses ve titreşim telefonunuzun bildirim ayarlarına bağlıdır.':(defaultMessages[status]||'Uygulama kapalıyken de bildirim almak için etkinleştirin.')}</p></div>
     {(enabled||status==='supported')&&<button type="button" className={styles.enable} disabled={busy} onClick={toggle}>{busy?'…':enabled?'Kapat':'Etkinleştir'}</button>}
    </div>
    {enabled&&<div className={styles.testBar}><button type="button" onClick={testDevice} disabled={testing}>{testing?'Sıraya alınıyor…':'Test bildirimi gönder'}</button>{testMessage&&<p role="status">{testMessage}</p>}</div>}
    <div className={styles.toolbar}><div className={styles.tabs}><button type="button" aria-pressed={filter==='all'} onClick={()=>{setFilter('all');setPage(0)}}>Tümü</button><button type="button" aria-pressed={filter==='unread'} onClick={()=>{setFilter('unread');setPage(0)}}>Okunmamış</button></div><button type="button" className={styles.mark} disabled={!unread} onClick={()=>mark(null)}><CheckCheck size={17}/> Tümünü okundu yap</button></div>
    {error&&<p className={styles.error} role="alert">{error}</p>}
    <div className={styles.list}>
     {loadError?<div className={styles.empty}><Clock size={28}/><strong>Bildirimler şu anda yüklenemiyor.</strong><button type="button" onClick={refresh}>Tekrar dene</button></div>:rows.length===0?<div className={styles.empty}><Bell size={30}/><strong>{filter==='unread'?'Okunmamış bildiriminiz yok.':'Henüz bildiriminiz yok.'}</strong></div>:rows.map(row=>{
      const copy=noticeCopy[row.kind],Icon=icons[row.kind]
      if(!copy||!Icon)return null
      return <button type="button" key={row.id} className={styles.item} data-unread={!row.read_at} onClick={()=>go(row)}>
       <span className={styles.itemIcon} data-priority={row.priority}><Icon size={20}/></span>
       <span className={styles.itemText}><strong>{copy.title}{labels[row.priority]&&<em>{labels[row.priority]}</em>}</strong><span>{copy.body}</span><time dateTime={row.created_at}>{new Date(row.created_at).toLocaleString('tr-TR',{dateStyle:'medium',timeStyle:'short'})}</time></span>
       {!row.read_at&&<span className={styles.dot}/>}<ChevronRight size={17}/>
      </button>
     })}
     {more&&<button className={styles.more} type="button" onClick={()=>setPage(x=>x+1)}>Daha fazla göster</button>}
    </div>
    {audit&&<div className={styles.audit}><span><b>{audit.devices}</b> Cihaz</span><span><b>{audit.sent}</b> Servise iletildi</span><span><b>{audit.pending}</b> Bekleyen</span><span><b>{audit.failed}</b> Başarısız / iptal</span></div>}
    <div className={styles.footer}><ShieldCheck size={16}/> Yalnızca hesabınıza yetkilendirilmiş bildirimler gösterilir.</div>
   </section></>}
 </div>
}
