'use client'
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {Archive,ArrowDownToLine,BookOpen,BookMarked,CheckCircle2,ChevronDown,ClipboardList,File,FileImage,FileSpreadsheet,FileText,FileVideo,Headphones,FileArchive,Folder,FolderOpen,GraduationCap,Grid2X2,Heart,LibraryBig,List,LockKeyhole,Plus,RefreshCw,Search,ShieldCheck,UploadCloud,X,Eye,Pencil,Trash2,Presentation,ScrollText} from 'lucide-react'
import s from './DigitalResources.module.css'
import DigitalPdfPreview from './DigitalPdfPreview'
import {uploadResource,getMediaUrl,streamDownload,STREAM_LIMIT} from './DigitalResourceTransport'

const BUCKET='digital-resources', TABLE='digital_resources', FAV='digital_resource_favorites'
const PREVIEW_MAX=5*1024*1024, PDF_PREVIEW_MAX=80*1024*1024, IMAGE_PREVIEW_MAX=40*1024*1024
const categories=[
 ['hafizlik','Hafızlık',BookMarked,'mint'],
 ['yuzune','Yüzüne Eğitim',BookOpen,'blue'],
 ['kap',"Kur’an’ı Anlama",GraduationCap,'purple'],
 ['tdb','Temel Dini Bilgiler',ScrollText,'amber'],
 ['tecvit','Tecvit & Tashih',BookOpen,'teal'],
 ['sinav','Sınav & Çalışma',ClipboardList,'rose'],
 ['kurumsal','Kurumsal Belgeler',Folder,'slate'],
 ['diger','Diğer Kaynaklar',FolderOpen,'blue']
]
const formats={
 pdf:['application/pdf','PDF','pdf',FileText],
 docx:['application/vnd.openxmlformats-officedocument.wordprocessingml.document','Word','word',FileText],
 doc:['application/msword','Word','word',FileText],
 xlsx:['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Excel','excel',FileSpreadsheet],
 xls:['application/vnd.ms-excel','Excel','excel',FileSpreadsheet],
 pptx:['application/vnd.openxmlformats-officedocument.presentationml.presentation','PowerPoint','ppt',Presentation],
 ppt:['application/vnd.ms-powerpoint','PowerPoint','ppt',Presentation],
 png:['image/png','Görsel','image',FileImage],jpg:['image/jpeg','Görsel','image',FileImage],
 jpeg:['image/jpeg','Görsel','image',FileImage],webp:['image/webp','Görsel','image',FileImage],gif:['image/gif','Görsel','image',FileImage],
 txt:['text/plain','Metin','text',FileText],csv:['text/csv','CSV','excel',FileSpreadsheet],
 mp4:['video/mp4','Video','video',FileVideo],webm:['video/webm','Video','video',FileVideo],mov:['video/quicktime','Video','video',FileVideo],m4v:['video/x-m4v','Video','video',FileVideo],mkv:['video/x-matroska','Video','video',FileVideo],avi:['video/x-msvideo','Video','video',FileVideo],
 mp3:['audio/mpeg','Ses','audio',Headphones],wav:['audio/wav','Ses','audio',Headphones],m4a:['audio/mp4','Ses','audio',Headphones],aac:['audio/aac','Ses','audio',Headphones],ogg:['audio/ogg','Ses','audio',Headphones],opus:['audio/opus','Ses','audio',Headphones],flac:['audio/flac','Ses','audio',Headphones],
 zip:['application/zip','ZIP','archive',FileArchive],rar:['application/vnd.rar','RAR','archive',FileArchive],'7z':['application/x-7z-compressed','7Z','archive',FileArchive]
}
const ext=name=>String(name||'').split('.').pop().toLowerCase()
const format=name=>formats[ext(name)]||['application/octet-stream','Dosya','text',File]
const cat=id=>categories.find(c=>c[0]===id)?.[1]||'Diğer Kaynaklar'
const size=n=>{const unit=n>=1073741824?['GB',1073741824]:n>=1048576?['MB',1048576]:n>=1024?['KB',1024]:['B',1];return (n/unit[1]).toLocaleString('tr-TR',{maximumFractionDigits:1})+' '+unit[0]}
const date=v=>new Intl.DateTimeFormat('tr-TR',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/Istanbul'}).format(new Date(v))
const statusLabel={published:'Yayında',draft:'Taslak',archived:'Arşivde',deleting:'Silme bekliyor'}
const clean=(v)=>String(v||'').toLocaleLowerCase('tr-TR').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/ı/g,'i')
const blank=(category='hafizlik')=>({title:'',description:'',category,folder_name:'',audience:'management',status:'published',teacherIds:[]})
const errorText=e=>e?.message||'İşlem tamamlanamadı.'
function saveBlob(blob,name){const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}

// Basic editable-format previews: extract bounded plain text from a DOCX locally.
// No document is sent to a third-party viewer and no embedded HTML is rendered.
async function wordText(blob){
 const b=new Uint8Array(await blob.arrayBuffer()), d=new DataView(b.buffer);let end=-1
 for(let i=b.length-22;i>=Math.max(0,b.length-65557);i--)if(d.getUint32(i,true)===0x06054b50){end=i;break}
 if(end<0)throw Error('Word önizlemesi okunamadı.')
 const entries=d.getUint16(end+10,true);let pos=d.getUint32(end+16,true)
 for(let i=0;i<entries;i++){
  if(pos+46>b.length||d.getUint32(pos,true)!==0x02014b50)break
  const method=d.getUint16(pos+10,true),compressed=d.getUint32(pos+20,true),uncompressed=d.getUint32(pos+24,true),len=d.getUint16(pos+28,true),extra=d.getUint16(pos+30,true),comment=d.getUint16(pos+32,true),offset=d.getUint32(pos+42,true)
  const name=new TextDecoder().decode(b.slice(pos+46,pos+46+len));pos+=46+len+extra+comment
  if(name!=='word/document.xml')continue
  if(uncompressed>2*1024*1024||offset+30>b.length||d.getUint32(offset,true)!==0x04034b50)throw Error('Belge önizleme sınırını aşıyor.')
  const start=offset+30+d.getUint16(offset+26,true)+d.getUint16(offset+28,true)
  if(start+compressed>b.length)throw Error('Word dosyası okunamadı.')
  let bytes=b.slice(start,start+compressed)
  if(method===8){
   const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();let total=0;const chunks=[]
   while(true){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>2*1024*1024){await reader.cancel();throw Error('Belge önizleme sınırını aşıyor.')}chunks.push(value)}
   bytes=new Uint8Array(await new Blob(chunks).arrayBuffer())
  }else if(method!==0)throw Error('Bu belge biçiminin önizlemesi desteklenmiyor.')
  const xml=new DOMParser().parseFromString(new TextDecoder().decode(bytes),'application/xml')
  const ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const paras=Array.from(xml.getElementsByTagNameNS(ns,'p')).map(p=>Array.from(p.getElementsByTagNameNS(ns,'t')).map(t=>t.textContent).join(''))
  return paras.join('\n').slice(0,50000)||'Belgede görüntülenebilir metin bulunamadı.'
 }
 throw Error('Word belgesi okunamadı.')
}

export default function DigitalResources({supabase,profile,profiles=[],canView=true,notificationTarget}){
 const manager=profile?.active===true&&['admin','super_admin'].includes(profile.role)
 const allowed=profile?.active===true&&(manager||(profile.role==='teacher'&&canView))
 const [items,setItems]=useState([]),[favorites,setFavorites]=useState(new Set()),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [category,setCategory]=useState('all'),[query,setQuery]=useState(''),[type,setType]=useState('all'),[folder,setFolder]=useState('all'),[sort,setSort]=useState('new'),[tab,setTab]=useState('published'),[view,setView]=useState('grid'),[limit,setLimit]=useState(24)
 const [editor,setEditor]=useState(null),[files,setFiles]=useState([]),[saving,setSaving]=useState(false),[progress,setProgress]=useState(''),[percent,setPercent]=useState(0),[canPause,setCanPause]=useState(false),[formError,setFormError]=useState(''),[dragging,setDragging]=useState(false)
 const [readerQuery,setReaderQuery]=useState(''),[readerLoading,setReaderLoading]=useState(false)
 const editToken=useRef(0)
 const teachers=profiles.filter(p=>p.active===true&&p.role==='teacher')
 const [preview,setPreview]=useState(null),[action,setAction]=useState(''),[sheet,setSheet]=useState(0)
 const fileInput=useRef(null),previewToken=useRef(0),blobUrl=useRef(null),dialogRef=useRef(null),uploadPaths=useRef(new Map()),cancelUpload=useRef(null)
 const refresh=useCallback(async()=>{
  if(!allowed)return
  setLoading(true);setError('')
  try{
   const data=[];let offset=0
   while(true){
    const r=await supabase.from(TABLE).select('*').order('created_at',{ascending:false}).order('id').range(offset,offset+199)
    if(r.error)throw r.error; data.push(...(r.data||[]));if((r.data||[]).length<200)break;offset+=200
   }
   const favs=[];offset=0
   while(true){
    const r=await supabase.from(FAV).select('resource_id').eq('user_id',profile.id).order('resource_id').range(offset,offset+199)
    if(r.error)throw r.error;favs.push(...(r.data||[]));if((r.data||[]).length<200)break;offset+=200
   }
   setItems(data);setFavorites(new Set(favs.map(r=>r.resource_id)))
  }catch(e){setError('Kaynaklar yüklenemedi. '+errorText(e))}finally{setLoading(false)}
 },[supabase,profile?.id,allowed])
 useEffect(()=>{refresh()},[refresh])
 useEffect(()=>{
  if(!allowed||notificationTarget?.kind!=='digital_resource')return
  let live=true
  supabase.from(TABLE).select('*').eq('id',notificationTarget.target_id).eq('status','published').maybeSingle().then(({data,error:e})=>{
   if(!live)return
   if(e||!data){setError('Kaynak artık görüntülenemiyor.');return}
   open(data)
  })
  return()=>{live=false}
 },[notificationTarget?.activation,allowed])
 useEffect(()=>{setLimit(24)},[category,query,type,folder,sort,tab])
 useEffect(()=>()=>{previewToken.current++;if(blobUrl.current)URL.revokeObjectURL(blobUrl.current);cancelUpload.current?.()},[])
 useEffect(()=>{if(!saving)return;const protect=e=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',protect);return()=>window.removeEventListener('beforeunload',protect)},[saving])
 const visible=useMemo(()=>items.filter(x=>x.status==='published'),[items])
 const scope=useMemo(()=>items.filter(x=>tab==='favorites'?x.status==='published'&&favorites.has(x.id):(x.status===tab||(tab==='archived'&&x.status==='deleting'))),[items,tab,favorites])
 const folderNames=useMemo(()=>Array.from(new Set(scope.filter(x=>category==='all'||x.category===category).map(x=>x.folder_name).filter(Boolean))).sort((a,b)=>a.localeCompare(b,'tr')),[scope,category])
 const results=useMemo(()=>{
  const needle=clean(query.trim())
  return scope.filter(x=>(category==='all'||x.category===category)&&(type==='all'||format(x.file_name)[2]===type)&&(folder==='all'||(folder===''?!x.folder_name:x.folder_name===folder))&&(!needle||clean([x.title,x.description,x.file_name,x.folder_name,cat(x.category)].join(' ')).includes(needle))).sort((a,b)=>sort==='az'?a.title.localeCompare(b.title,'tr'):sort==='size'?b.file_size-a.file_size:sort==='old'?new Date(a.created_at)-new Date(b.created_at):new Date(b.created_at)-new Date(a.created_at))
 },[scope,category,type,folder,query,sort])
 const clear=()=>{setCategory('all');setQuery('');setType('all');setFolder('all')}
 const closePreview=()=>{previewToken.current++;if(blobUrl.current)URL.revokeObjectURL(blobUrl.current);blobUrl.current=null;setPreview(null)}
 const closeEditor=()=>{if(saving)return;editToken.current++;setReaderLoading(false);setEditor(null);setFiles([]);uploadPaths.current.clear();setFormError('');setProgress('')}
 useEffect(()=>{
  if(!editor&&!preview)return
  const el=dialogRef.current;const before=document.activeElement
  el?.focus()
  const listener=e=>{if(e.key==='Escape'){if(editor&&!saving)closeEditor();else if(preview)closePreview()}
   if(e.key==='Tab'&&el){const nodes=Array.from(el.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], iframe')).filter(n=>n.getClientRects().length);const first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&(document.activeElement===first||document.activeElement===el)){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}
  };document.addEventListener('keydown',listener);return()=>{document.removeEventListener('keydown',listener);before?.focus()}
 },[Boolean(editor),Boolean(preview),saving])
 const add=()=>{editToken.current++;setReaderLoading(false);setReaderQuery('');uploadPaths.current.clear();setFiles([]);setFormError('');setProgress('');setEditor({...blank(category==='all'?'hafizlik':category),folder_name:folder==='all'?'':folder})}
 async function edit(x){
  const token=++editToken.current
  setFormError('');setProgress('');setFiles([]);setReaderQuery('');setReaderLoading(x.audience==='selected')
  setEditor({id:x.id,title:x.title,description:x.description,category:x.category,folder_name:x.folder_name||'',audience:x.audience,status:x.status,file_name:x.file_name,teacherIds:[]})
  if(x.audience!=='selected')return
  const {data,error}=await supabase.from('digital_resource_readers').select('teacher_id').eq('resource_id',x.id).limit(1000)
  if(token!==editToken.current)return
  if(error){setEditor(null);setReaderLoading(false);setError('Dosya erişim listesi yüklenemedi. '+errorText(error));return}
  setEditor(prev=>prev?.id===x.id?{...prev,teacherIds:(data||[]).map(r=>r.teacher_id)}:prev)
  setReaderLoading(false)
 }
 function choose(list){
  if(saving)return
  const picked=Array.from(list||[]),good=[],bad=[]
  for(const f of picked){if(!formats[ext(f.name)]||!f.name||f.name.length>255||f.size<1)bad.push(f.name);else good.push(f)}
  setFiles(prev=>[...prev,...good])
  setFormError(bad.length?'Desteklenmeyen veya geçersiz dosya: '+bad.join(', '):'')
 }
 async function submit(e){
  e.preventDefault();if(!manager||saving||readerLoading||!editor)return
  if(editor.id&&!editor.title.trim())return setFormError('Kaynak başlığı zorunludur.')
  if(!editor.id&&!files.length)return setFormError('En az bir dosya seçiniz.')
  const teacherIds=editor.audience==='selected'?editor.teacherIds.filter(id=>teachers.some(p=>p.id===id)):[]
  if(editor.audience==='selected'&&!teacherIds.length)return setFormError('En az bir etkin öğretici seçiniz.')
  setSaving(true);setPercent(0);setFormError('');setNotice('')
  let done=0
  try{
   const base={description:editor.description.trim(),category:editor.category,folder_name:editor.folder_name.trim(),audience:editor.audience,status:editor.status}
   if(editor.id){
    const r=await supabase.rpc('save_digital_resource',{p_resource_id:editor.id,p_data:{...base,title:editor.title.trim()},p_teachers:teacherIds})
    if(r.error)throw r.error
    setNotice('Kaynak bilgileri güncellendi.')
   }else{
    for(let i=0;i<files.length;i++){
     const f=files[i];setProgress((i+1)+' / '+files.length+' — '+f.name);setPercent(0)
     let path=uploadPaths.current.get(f);if(!path){path=profile.id+'/'+crypto.randomUUID()+'.'+ext(f.name);uploadPaths.current.set(f,path)}
     const mime=format(f.name)[0]
     await uploadResource(supabase,BUCKET,path,f,mime,(loaded,total)=>setPercent(Math.min(100,Math.round(100*loaded/total))),cb=>{cancelUpload.current=cb;setCanPause(!!cb)})
     const title=(files.length===1&&editor.title.trim()?editor.title.trim():f.name.replace(/\.[^.]+$/,'')).slice(0,160).trim()||f.name.slice(0,160)
     const result=await supabase.rpc('save_digital_resource',{p_resource_id:null,p_data:{...base,title,storage_path:path,file_name:f.name,file_size:f.size,mime_type:mime},p_teachers:teacherIds})
     if(result.error){await supabase.storage.from(BUCKET).remove([path]);uploadPaths.current.delete(f);throw result.error}
     uploadPaths.current.delete(f);done++
    }
    setNotice(done+' kaynak '+(editor.status==='published'?'yayımlandı.':'taslak olarak kaydedildi.'))
   }
   setTab(editor.status);clear();setEditor(null);setFiles([]);await refresh()
  }catch(err){setFormError((done?done+' dosya kaydedildi. Kalan dosyalar: ':'')+errorText(err));if(done){setFiles(prev=>prev.slice(done));await refresh()}}
  finally{setSaving(false);setProgress('');setCanPause(false);cancelUpload.current=null}
 }
 async function toggleFavorite(x){
  if(action)return;setAction('fav-'+x.id);setError('')
  try{
   const has=favorites.has(x.id)
   const r=has?await supabase.from(FAV).delete().eq('resource_id',x.id).eq('user_id',profile.id):await supabase.from(FAV).insert({user_id:profile.id,resource_id:x.id})
   if(r.error)throw r.error;setFavorites(prev=>{const next=new Set(prev);has?next.delete(x.id):next.add(x.id);return next})
  }catch(e){setError('Favoriler güncellenemedi. '+errorText(e))}finally{setAction('')}
 }
 async function permanentlyDelete(x){
  if(!manager||action||!['archived','deleting'].includes(x.status))return
  if(x.status==='archived'&&!window.confirm('“'+x.file_name+'” dosyası kalıcı olarak silinecek. Bu işlem geri alınamaz. Devam edilsin mi?'))return
  setAction('delete-'+x.id);setError('');setNotice('')
  try{
   const begin=await supabase.rpc('begin_digital_resource_deletion',{p_resource_id:x.id})
   if(begin.error)throw begin.error
   if(begin.data){
    const removed=await supabase.storage.from(BUCKET).remove([begin.data])
    if(removed.error)throw removed.error
    const finish=await supabase.rpc('finish_digital_resource_deletion',{p_resource_id:x.id})
    if(finish.error)throw finish.error
   }
   setItems(prev=>prev.filter(item=>item.id!==x.id))
   setFavorites(prev=>new Set([...prev].filter(id=>id!==x.id)))
   setNotice('Dosya kalıcı olarak silindi.')
  }catch(e){
   await refresh()
   setError('Silme tamamlanamadı. Dosya arşivdeyse işlemi yeniden deneyiniz. '+errorText(e))
  }finally{setAction('')}
 }
 async function download(x){
  if(action)return;setAction('download-'+x.id);setError('')
  try{if(x.file_size>STREAM_LIMIT||['video','audio','archive'].includes(format(x.file_name)[2])){await streamDownload(supabase,BUCKET,x.storage_path,x.file_name)}else{const {data,error}=await supabase.storage.from(BUCKET).download(x.storage_path);if(error)throw error;saveBlob(data,x.file_name)}}
  catch(e){setError('Dosya indirilemedi. '+errorText(e));if(preview)setPreview(p=>p?{...p,warning:'İndirme başarısız. Tekrar deneyiniz.'}:p)}finally{setAction('')}
 }
 async function open(x){
  closePreview();const token=++previewToken.current;setSheet(0);setPreview({item:x,loading:true})
  const extension=ext(x.file_name),kind=format(x.file_name)[2]
  try{
   if(['video','audio'].includes(kind)){const url=await getMediaUrl(supabase,BUCKET,x.storage_path);if(token===previewToken.current)setPreview({item:x,kind,url});return}
   if(!['pdf','image','text'].includes(kind)&&!['xlsx','docx','csv'].includes(extension)){if(token===previewToken.current)setPreview({item:x,warning:'Bu dosya biçimi için tarayıcı önizlemesi yok. Orijinal dosyayı indirebilirsiniz.'});return}
   if((['xlsx','docx','csv','txt'].includes(extension)&&x.file_size>PREVIEW_MAX)||(kind==='pdf'&&x.file_size>PDF_PREVIEW_MAX)||(kind==='image'&&x.file_size>IMAGE_PREVIEW_MAX)){if(token===previewToken.current)setPreview({item:x,warning:'Dosya cihazda güvenli önizleme için çok büyük. Orijinalini tam boyutuyla indirebilirsiniz.'});return}
   const {data,error}=await supabase.storage.from(BUCKET).download(x.storage_path);if(error)throw error
   if(token!==previewToken.current)return
   if(kind==='pdf'){
    const header=await data.slice(0,1024).text()
    if(!header.includes('%PDF-'))throw Error('Geçerli PDF başlığı bulunamadı.')
    if(token!==previewToken.current)return
    setPreview({item:x,blob:data,kind})
   }else if(kind==='image'){
    blobUrl.current=URL.createObjectURL(new Blob([data],{type:format(x.file_name)[0]}));setPreview({item:x,url:blobUrl.current,kind})
   }else if(extension==='xlsx'){
    const E=await import('exceljs'),wb=new (E.default||E).Workbook();await wb.xlsx.load(await data.arrayBuffer())
    const sheets=wb.worksheets.slice(0,20).map(ws=>({name:ws.name,rows:Array.from({length:Math.min(ws.rowCount,100)},(_,i)=>Array.from({length:Math.min(ws.columnCount,20)},(_,j)=>String(ws.getCell(i+1,j+1).text||'').slice(0,500)))}))
    if(token===previewToken.current)setPreview({item:x,sheets,kind:'sheet'})
   }else{
    const text=extension==='docx'?await wordText(data):(await data.text()).slice(0,50000)
    if(token===previewToken.current)setPreview({item:x,text,kind:'text'})
   }
  }catch(e){if(token===previewToken.current)setPreview({item:x,warning:'Önizleme açılamadı. Orijinal dosyayı indirmeyi deneyiniz.'})}
 }
 if(!allowed)return <div className={s.empty}><LockKeyhole size={36}/><h3>Bu alan için erişim yetkiniz yok.</h3></div>
 const tabs=[['published','Tüm kaynaklar',visible.length],['favorites','Favorilerim',visible.filter(x=>favorites.has(x.id)).length],...(manager?[['draft','Taslaklar',items.filter(x=>x.status==='draft').length],['archived','Arşiv',items.filter(x=>x.status==='archived'||x.status==='deleting').length]]:[])]
 return <div className={s.root}>
  <section className={s.hero}>
   <div className={s.heroBody}><div className={s.eyebrow}><LibraryBig size={17}/> E-GÖLKENT · EĞİTİM KAYNAKLARI</div><h2>Bilgiye tek noktadan<br/>erişim.</h2><p>Ders materyallerini, eğitim dokümanlarını ve kurumsal kaynakları keşfedin.</p><div className={s.heroActions}>{manager&&<button className={s.heroPrimary} onClick={add}><Plus size={19}/> Kaynak yükle</button>}<button className={s.heroSecondary} onClick={refresh} disabled={loading}><RefreshCw size={16} className={loading?s.spin:''}/> Yenile</button></div></div>
   <div className={s.heroArt} aria-hidden="true"><div className={s.artOrbit}/><div className={s.artBack}><FolderOpen size={63}/><i/><i/></div><div className={s.artFront}><BookOpen size={50}/><i/><i/><i/></div><div className={s.artLock}><ShieldCheck size={23}/></div></div>
   <div className={s.heroStats}><div><strong>{loading?'—':visible.length}</strong><span>Yayımlanan kaynak</span></div><div><strong>{categories.length}</strong><span>Kaynak kategorisi</span></div><div><strong>{loading?'—':visible.filter(x=>favorites.has(x.id)).length}</strong><span>Favorilerim</span></div></div>
  </section>
  <div className={s.sectionHeading}><h3>Kategoriler</h3><button className={s.textButton} onClick={()=>{setCategory('all');setFolder('all');setTab('published')}}>Tüm kategoriler</button></div>
  <div className={s.categories}>{categories.map(([id,label,Icon,tone])=><button key={id} type="button" aria-pressed={category===id} className={s.category+' '+(category===id?s.categoryActive:'')} onClick={()=>{setCategory(category===id?'all':id);setFolder('all');setTab('published')}}><span className={s.catIcon+' '+s[tone]}><Icon size={21}/></span><span className={s.catInfo}><b>{label}</b><small>{loading?'—':visible.filter(x=>x.category===id).length} kaynak</small></span></button>)}</div>
  <section className={s.library}>
   <div className={s.tabs} role="group" aria-label="Kaynak görünümü">{tabs.map(([id,label,count])=><button key={id} onClick={()=>{setTab(id);clear()}} aria-pressed={tab===id} className={tab===id?s.selectedTab:''}>{id==='favorites'&&<Heart size={16}/>} {label} <span>{loading?'—':count}</span></button>)}</div>
   <div className={s.filters}><label className={s.search}><Search size={19}/><input aria-label="Kaynak ara" placeholder="Başlık, dosya veya içerik açıklaması ara..." value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button aria-label="Aramayı temizle" onClick={()=>setQuery('')}><X size={17}/></button>}</label><select aria-label="Dosya türü" value={type} onChange={e=>setType(e.target.value)}><option value="all">Tüm dosya türleri</option><option value="pdf">PDF</option><option value="word">Word</option><option value="excel">Excel / CSV</option><option value="ppt">PowerPoint</option><option value="image">Görseller</option><option value="text">Metin</option><option value="video">Videolar</option><option value="audio">Ses kayıtları</option><option value="archive">Arşiv dosyaları</option></select><select aria-label="Alt klasör" value={folder} onChange={e=>setFolder(e.target.value)}><option value="all">Tüm klasörler</option><option value="">Klasörsüz</option>{folderNames.map(name=><option key={name} value={name}>{name}</option>)}</select><select aria-label="Sıralama" value={sort} onChange={e=>setSort(e.target.value)}><option value="new">En yeni</option><option value="old">En eski</option><option value="az">A–Z</option><option value="size">Dosya boyutu</option></select><div className={s.switch}><button aria-label="Kart görünümü" title="Kart görünümü" aria-pressed={view==='grid'} className={view==='grid'?s.switchActive:''} onClick={()=>setView('grid')}><Grid2X2 size={19}/></button><button aria-label="Liste görünümü" title="Liste görünümü" aria-pressed={view==='list'} className={view==='list'?s.switchActive:''} onClick={()=>setView('list')}><List size={20}/></button></div></div>
   <div className={s.resultBar}><b>{category==='all'?tabs.find(t=>t[0]===tab)?.[1]:cat(category)}</b><span>{loading?'Yükleniyor…':results.length+' kaynak'}</span>{(category!=='all'||query||type!=='all'||folder!=='all')&&<button className={s.textButton} onClick={clear}>Filtreleri temizle</button>}</div>
   {error&&<div role="alert" className={s.error}>{error}<button onClick={()=>setError('')} aria-label="Mesajı kapat"><X size={16}/></button></div>}
   {notice&&<div role="status" className={s.notice}><CheckCircle2 size={17}/>{notice}<button onClick={()=>setNotice('')} aria-label="Mesajı kapat"><X size={16}/></button></div>}
   {loading?<div className={s.loading}><RefreshCw className={s.spin} size={26}/> Kaynaklar yükleniyor…</div>:!results.length?<div className={s.empty}><div className={s.emptyIcon}>{tab==='favorites'?<Heart size={32}/>:tab==='archived'?<Archive size={32}/>:<FolderOpen size={34}/>}</div><h3>{error?'Kaynaklar görüntülenemedi':query||type!=='all'||folder!=='all'?'Aramanıza uygun kaynak bulunamadı':tab==='favorites'?'Henüz favoriniz yok':tab==='draft'?'Henüz taslak yok':tab==='archived'?'Arşivde kaynak yok':'Henüz kaynak eklenmedi'}</h3><p>{error?'Yenileyerek tekrar deneyebilirsiniz.':tab==='favorites'?'Sık kullandığınız kaynakları kalp simgesiyle favorilerinize ekleyin.':query||type!=='all'||folder!=='all'?'Farklı bir arama yapabilir veya filtreleri temizleyebilirsiniz.':manager?'Dosya yükleyerek bu alanı eğitim ve kurum kaynaklarınızla doldurun.':'İdare tarafından eklenen kaynaklar burada yer alacaktır.'}</p>{error?<button className={s.primary} onClick={refresh}>Tekrar dene</button>:query||type!=='all'||folder!=='all'?<button className={s.outline} onClick={clear}>Filtreleri temizle</button>:manager&&tab==='published'?<button className={s.primary} onClick={add}><Plus size={17}/> İlk kaynağı yükle</button>:null}</div>:
    <div className={view==='grid'?s.resourceGrid:s.resourceList}>{results.slice(0,limit).map(x=>{const [,label,tone,Icon]=format(x.file_name);return <article className={s.resource} key={x.id}>
     <div className={s.fileTop}><div className={s.fileIcon+' '+s[tone]}><Icon size={28}/></div><span className={s.format}>{label}</span>{x.audience!=='teachers'&&<span title={x.audience==='selected'?'Seçili öğreticiler ve idare':'Yalnızca idare'} className={s.restricted}><LockKeyhole size={14}/></span>}{x.status==='published'&&<button className={s.favorite+' '+(favorites.has(x.id)?s.favorited:'')} onClick={()=>toggleFavorite(x)} title={favorites.has(x.id)?'Favoriden çıkar':'Favoriye ekle'} aria-label={favorites.has(x.id)?'Favoriden çıkar':'Favoriye ekle'} aria-pressed={favorites.has(x.id)} disabled={!!action}><Heart size={19} fill={favorites.has(x.id)?'currentColor':'none'}/></button>}</div>
     <div className={s.fileBody}><small>{cat(x.category)}{x.folder_name?' / '+x.folder_name:''}{x.status!=='published'?' · '+statusLabel[x.status]:''}</small><h4 title={x.title}>{x.title}</h4>{x.description&&<p title={x.description}>{x.description}</p>}<div className={s.meta}><span>{size(x.file_size)}</span><span>·</span><span>{date(x.created_at)}</span></div></div>
     <div className={s.cardActions}>{x.status!=='deleting'&&<><button className={s.viewBtn} onClick={()=>open(x)}><Eye size={16}/> İncele</button><button className={s.downloadBtn} onClick={()=>download(x)} disabled={!!action} title="Dosyayı indir" aria-label={x.title+' dosyasını indir'}>{action==='download-'+x.id?<RefreshCw className={s.spin} size={17}/>:<ArrowDownToLine size={18}/>}</button>{manager&&<button className={s.downloadBtn} onClick={()=>edit(x)} title="Kaynağı düzenle" aria-label={x.title+' kaynağını düzenle'} disabled={!!action}><Pencil size={16}/></button>}</>}
      {manager&&['archived','deleting'].includes(x.status)&&<button type="button" className={s.deleteBtn} disabled={!!action} onClick={()=>permanentlyDelete(x)} aria-label={x.title+(x.status==='deleting'?' silmeyi tamamla':' kalıcı sil')}>
       {action==='delete-'+x.id?<RefreshCw className={s.spin} size={16}/>:<Trash2 size={16}/>} {action==='delete-'+x.id?'Siliniyor…':x.status==='deleting'?'Silmeyi tamamla':'Kalıcı sil'}
      </button>}
     </div>
    </article>})}</div>}
   {!loading&&results.length>limit&&<button className={s.more} onClick={()=>setLimit(n=>n+24)}>Daha fazla göster <ChevronDown size={16}/></button>}
  </section>
  <div className={s.footer}><ShieldCheck size={15}/> Kurum içi güvenli erişim · E-GÖLKENT</div>
  {editor&&<div className={s.overlay}><div className={s.modal} role="dialog" aria-modal="true" aria-labelledby="resource-editor-title" tabIndex={-1} ref={dialogRef}><div className={s.modalHeader}><div><h3 id="resource-editor-title">{editor.id?'Kaynağı düzenle':'Yeni kaynak yükle'}</h3><p>{editor.id?editor.file_name:'Bir veya birden fazla dosyayı koleksiyona ekleyin.'}</p></div><button className={s.iconButton} aria-label="Kapat" disabled={saving} onClick={closeEditor}><X size={22}/></button></div>
   <form onSubmit={submit} className={s.editor}>
    {!editor.id&&<><input ref={fileInput} type="file" multiple accept={Object.keys(formats).map(x=>'.'+x).join(',')} className={s.hidden} onChange={e=>{choose(e.target.files);e.target.value=''}}/><button type="button" className={s.dropzone+' '+(dragging?s.dropActive:'')} disabled={saving} onClick={()=>fileInput.current?.click()} onDragOver={e=>{e.preventDefault();if(!saving)setDragging(true)}} onDragLeave={()=>setDragging(false)} onDrop={e=>{e.preventDefault();setDragging(false);choose(e.dataTransfer.files)}}><UploadCloud size={30}/><b>Dosya seçin veya buraya bırakın</b><span>PDF, Office, görsel, video, ses ve arşiv · Büyük dosyalar parçalı yüklenir</span></button>{files.length>0&&<div className={s.fileQueue}>{files.map((f,i)=><div key={i}><File size={16}/><b>{f.name}</b><small>{size(f.size)}</small><button type="button" disabled={saving} className={s.iconButton} aria-label={f.name+' dosyasını kaldır'} onClick={()=>setFiles(prev=>prev.filter((_,j)=>j!==i))}><X size={16}/></button></div>)}</div>}</>}
    {(editor.id||files.length<=1)&&<label>Kaynak başlığı {editor.id?'':'(isteğe bağlı)'}<input maxLength={160} value={editor.title} required={!!editor.id} disabled={saving} placeholder="Boşsa dosya adı kullanılır" onChange={e=>setEditor({...editor,title:e.target.value})}/></label>}
    <label>Açıklama<textarea rows={3} maxLength={3000} disabled={saving} value={editor.description} placeholder="Kaynağın içeriği, kullanım amacı veya notlar" onChange={e=>setEditor({...editor,description:e.target.value})}/></label>
    <div className={s.formGrid}><label>Kategori<select value={editor.category} disabled={saving} onChange={e=>setEditor({...editor,category:e.target.value})}>{categories.map(c=><option key={c[0]} value={c[0]}>{c[1]}</option>)}</select></label><label>Erişim<select value={editor.audience} disabled={saving||readerLoading} onChange={e=>setEditor({...editor,audience:e.target.value})}><option value="teachers">Tüm öğreticiler ve idare</option><option value="selected">Seçili öğreticiler ve idare</option><option value="management">Yalnızca idare</option></select></label></div>
    {editor.audience==='selected'&&<fieldset className={s.readerPicker} disabled={saving||readerLoading}>
     <legend>Dosyayı kimler görebilir?</legend>
     {readerLoading?<p role="status">Erişim listesi yükleniyor…</p>:<>
      <label>Öğretici ara<input type="search" value={readerQuery} onChange={e=>setReaderQuery(e.target.value)}/></label>
      <div className={s.readerList}>{teachers.filter(p=>clean(p.full_name).includes(clean(readerQuery.trim()))).map(p=><label key={p.id}>
       <input type="checkbox" checked={editor.teacherIds.includes(p.id)} onChange={e=>{const checked=e.target.checked;setEditor(prev=>({...prev,teacherIds:checked?[...new Set([...prev.teacherIds,p.id])]:prev.teacherIds.filter(id=>id!==p.id)}))}}/>
       <span>{p.full_name||'İsimsiz öğretici'}</span>
      </label>)}</div>
      <small>{editor.teacherIds.filter(id=>teachers.some(t=>t.id===id)).length} etkin öğretici seçili. İdare her zaman erişebilir.</small>
     </>}
    </fieldset>}
    <label>Alt klasör (isteğe bağlı)<input list="digital-resource-folder-options" maxLength={80} value={editor.folder_name} disabled={saving} onChange={e=>setEditor({...editor,folder_name:e.target.value})} placeholder="Örn. 1. Dönem / Ders Materyalleri"/><datalist id="digital-resource-folder-options">{Array.from(new Set(items.filter(x=>x.category===editor.category).map(x=>x.folder_name).filter(Boolean))).map(name=><option key={name} value={name}/>)}</datalist></label>
    <label>Yayın durumu<select value={editor.status} disabled={saving} onChange={e=>setEditor({...editor,status:e.target.value})}><option value="published">Yayında</option><option value="draft">Taslak</option>{editor.id&&<option value="archived">Arşivle (öğreticilere gizle)</option>}</select></label>
    {formError&&<div role="alert" className={s.error}>{formError}</div>}{progress&&<div className={s.transfer}><div role="status" className={s.transferLine}><RefreshCw size={17} className={s.spin}/><span>{progress}</span><b>{percent}%</b></div><progress aria-label="Dosya yükleme ilerlemesi" max={100} value={percent}/>{canPause&&<button type="button" className={s.outline} onClick={()=>cancelUpload.current?.()}>Yüklemeyi durdur</button>}</div>}
    <div className={s.modalActions}><button type="button" className={s.outline} disabled={saving} onClick={closeEditor}>Vazgeç</button><button className={s.primary} type="submit" disabled={saving||readerLoading}>{saving?'Kaydediliyor…':editor.id?'Değişiklikleri kaydet':editor.status==='draft'?'Taslak kaydet':'Yükle ve yayımla'}</button></div>
   </form></div></div>}
  {preview&&<div className={s.overlay}><div className={s.previewModal} role="dialog" aria-modal="true" aria-labelledby="resource-preview-title" tabIndex={-1} ref={dialogRef}><div className={s.modalHeader}><div><h3 id="resource-preview-title">{preview.item.title}</h3><p>{preview.item.file_name} · {size(preview.item.file_size)}</p></div><button className={s.iconButton} aria-label="Kapat" onClick={closePreview}><X size={22}/></button></div><div className={s.previewBody}>
   {preview.warning&&preview.kind&&<div role="alert" className={s.error}>{preview.warning}</div>}{preview.loading?<div className={s.loading}><RefreshCw className={s.spin} size={27}/> Dosya açılıyor…</div>:preview.kind==='video'||preview.kind==='audio'?<div className={s.mediaPreview}>{preview.kind==='video'?<video key={preview.url} src={preview.url} controls playsInline preload="metadata" className={s.videoPlayer} onError={()=>setPreview(p=>p?{...p,mediaError:true}:p)}/>:<div className={s.audioPlayer}><span className={s.audioIcon}><Headphones size={42}/></span><h4>{preview.item.title}</h4><audio key={preview.url} controls preload="metadata" src={preview.url} onError={()=>setPreview(p=>p?{...p,mediaError:true}:p)}/></div>}{preview.mediaError&&<div role="alert" className={s.error}>Oynatma açılamadı. Bağlantıyı yenileyebilir veya dosyayı indirebilirsiniz. Bazı biçimler cihazınızda desteklenmeyebilir.<button type="button" onClick={()=>open(preview.item)} title="Bağlantıyı yenile"><RefreshCw size={17}/></button></div>}</div>:preview.kind==='pdf'?<DigitalPdfPreview key={preview.item.id} blob={preview.blob} title={preview.item.title}/>:preview.kind==='image'?<img alt={preview.item.title} src={preview.url} className={s.previewImage}/>:preview.kind==='sheet'?<><div className={s.sheetBar}><select aria-label="Çalışma sayfası" value={sheet} onChange={e=>setSheet(Number(e.target.value))}>{preview.sheets.map((x,i)=><option value={i} key={i}>{x.name}</option>)}</select><span>Önizleme · İlk 100 satır / 20 sütun</span></div><div className={s.sheetWrap}><table><tbody>{preview.sheets[sheet]?.rows.map((row,i)=><tr key={i}><th>{i+1}</th>{row.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table></div></>:preview.kind==='text'?<><p className={s.previewHint}>Metin önizleme · Tam biçimlendirme için orijinal dosyayı indirin.</p><pre className={s.textPreview}>{preview.text}</pre></>:<div className={s.empty}><File size={38}/><p>{preview.warning}</p></div>}
   </div><div className={s.modalActions}><button className={s.outline} onClick={closePreview}>Kapat</button><button className={s.primary} disabled={!!action} onClick={()=>download(preview.item)}><ArrowDownToLine size={18}/> {action?'Hazırlanıyor…':'Orijinal dosyayı indir'}</button></div></div></div>}
 </div>
}
