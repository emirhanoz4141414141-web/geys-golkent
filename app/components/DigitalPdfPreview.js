'use client'
import {useEffect,useRef,useState} from 'react'
import {ChevronLeft,ChevronRight,Maximize,Minus,Plus,RefreshCw,FileWarning} from 'lucide-react'
import styles from './DigitalPdfPreview.module.css'

const VERSION='6.5.438'
const ASSETS='/pdfjs/'+VERSION+'/'
let enginePromise=null

function loadEngine(){
 if(window.__golkentPdf6?.version===VERSION)return Promise.resolve(window.__golkentPdf6)
 if(enginePromise)return enginePromise
 enginePromise=new Promise((resolve,reject)=>{
  const script=document.createElement('script')
  script.type='module'
  script.src=ASSETS+'loader.mjs'
  let settled=false
  const finish=(error)=>{
   if(settled)return
   settled=true;clearTimeout(timeout);script.remove()
   if(error){enginePromise=null;reject(error)}
   else resolve(window.__golkentPdf6)
  }
  const timeout=setTimeout(()=>finish(new Error('PDF görüntüleyicisinin yüklenmesi zaman aşımına uğradı.')),25000)
  script.onload=()=>finish(window.__golkentPdf6?.version===VERSION?null:new Error('PDF görüntüleyicisi başlatılamadı.'))
  script.onerror=()=>finish(new Error('PDF görüntüleyicisi yüklenemedi.'))
  document.head.appendChild(script)
 })
 return enginePromise
}

function message(e){
 if(e?.name==='PasswordException')return 'Bu PDF parola korumalı. Dosyayı indirip parolasıyla açabilirsiniz.'
 if(e?.name==='InvalidPDFException')return 'PDF dosyası bozuk veya geçerli bir PDF değil.'
 return 'PDF önizlemesi oluşturulamadı. Yeniden deneyebilir veya orijinal dosyayı indirebilirsiniz.'
}

export default function DigitalPdfPreview({blob,title}){
 const [pdf,setPdf]=useState(null),[page,setPage]=useState(1),[zoom,setZoom]=useState(1),[width,setWidth]=useState(0)
 const [phase,setPhase]=useState('loading'),[error,setError]=useState(''),[attempt,setAttempt]=useState(0)
 const viewportRef=useRef(null),mountRef=useRef(null)
 useEffect(()=>{
  const el=viewportRef.current
  if(!el)return
  const measure=()=>setWidth(Math.max(1,Math.floor(el.clientWidth-24)))
  measure()
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null
  observer?.observe(el);window.addEventListener('resize',measure)
  return()=>{observer?.disconnect();window.removeEventListener('resize',measure)}
 },[])
 useEffect(()=>{
  let active=true, task
  setPdf(null);setPage(1);setZoom(1);setError('');setPhase('loading')
  ;(async()=>{
   try{
    const engine=await loadEngine()
    const bytes=new Uint8Array(await blob.arrayBuffer())
    if(!active)return
    const base=new URL(ASSETS,window.location.origin).href
    engine.GlobalWorkerOptions.workerSrc=base+'pdf.worker.min.mjs'
    task=engine.getDocument({data:bytes,cMapUrl:base+'cmaps/',cMapPacked:true,standardFontDataUrl:base+'standard_fonts/',wasmUrl:base+'wasm/',iccUrl:base+'iccs/',isEvalSupported:false,enableXfa:false,isOffscreenCanvasSupported:false})
    const doc=await task.promise
    if(!active)return
    setPdf(doc)
   }catch(e){if(active){setPhase('error');setError(message(e))}}
  })()
  return()=>{active=false;if(task)void task.destroy().catch(()=>{})}
 },[blob,attempt])
 useEffect(()=>{
  if(!pdf||!width)return
  let active=true,renderTask,canvas
  const mount=mountRef.current
  if(!mount)return
  setPhase('rendering');setError('')
  ;(async()=>{
   try{
    const current=await pdf.getPage(page)
    if(!active)return
    const base=current.getViewport({scale:1})
    if(!base.width||!base.height)throw Error('Geçersiz sayfa ölçüsü')
    const scale=Math.min(4,width/base.width*zoom)
    const viewport=current.getViewport({scale})
    // Limit pixels and dimensions so large PDFs do not exhaust mobile memory.
    const factor=Math.min(2,window.devicePixelRatio||1,Math.sqrt(8000000/(viewport.width*viewport.height)),8192/viewport.width,8192/viewport.height)
    canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.floor(viewport.width*factor));canvas.height=Math.max(1,Math.floor(viewport.height*factor))
    canvas.style.width=Math.round(viewport.width)+'px';canvas.style.height=Math.round(viewport.height)+'px'
    canvas.setAttribute('role','img');canvas.setAttribute('aria-label',(title||'PDF')+' — sayfa '+page)
    canvas.dataset.pdfPage=String(page)
    const transform=[canvas.width/viewport.width,0,0,canvas.height/viewport.height,0,0]
    renderTask=current.render({canvas,viewport,transform,background:'rgb(255,255,255)'})
    await renderTask.promise
    if(!active){canvas.width=0;canvas.height=0;return}
    const old=mount.querySelector('canvas')
    mount.replaceChildren(canvas)
    if(old){old.width=0;old.height=0}
    viewportRef.current?.scrollTo({top:0,left:0})
    setPhase('ready')
   }catch(e){
    if(active&&e?.name!=='RenderingCancelledException'){setError(message(e));setPhase('error')}
   }
  })()
  return()=>{active=false;renderTask?.cancel();if(canvas&&canvas.parentNode!==mount){canvas.width=0;canvas.height=0}}
 },[pdf,page,zoom,width,title])
 useEffect(()=>()=>{const canvas=mountRef.current?.querySelector('canvas');if(canvas){canvas.width=0;canvas.height=0}},[])
 const move=n=>{if(pdf)setPage(p=>Math.max(1,Math.min(pdf.numPages,p+n)))}
 const busy=phase==='loading'||phase==='rendering'
 return <div className={styles.reader} aria-label="PDF görüntüleyici">
  <div className={styles.toolbar}>
   <div className={styles.tools}>
    <button type="button" onClick={()=>move(-1)} disabled={!pdf||page<=1} aria-label="Önceki sayfa" title="Önceki sayfa"><ChevronLeft size={20}/></button>
    <span className={styles.counter} aria-live="polite">{pdf?<><b>{page}</b> / {pdf.numPages}</>:'— / —'}</span>
    <button type="button" onClick={()=>move(1)} disabled={!pdf||page>=pdf.numPages} aria-label="Sonraki sayfa" title="Sonraki sayfa"><ChevronRight size={20}/></button>
   </div>
   <div className={styles.tools}>
    <button type="button" onClick={()=>setZoom(z=>Math.max(.75,z-.25))} disabled={!pdf||zoom<=.75} aria-label="Uzaklaştır" title="Uzaklaştır"><Minus size={18}/></button>
    <span className={styles.counter}>{Math.round(zoom*100)}%</span>
    <button type="button" onClick={()=>setZoom(z=>Math.min(2,z+.25))} disabled={!pdf||zoom>=2} aria-label="Yakınlaştır" title="Yakınlaştır"><Plus size={18}/></button>
    <button type="button" onClick={()=>setZoom(1)} disabled={!pdf||zoom===1} aria-label="Sayfayı genişliğe sığdır" title="Genişliğe sığdır"><Maximize size={17}/></button>
   </div>
  </div>
  <div className={styles.viewport} ref={viewportRef} aria-busy={busy}>
   <div ref={mountRef} className={styles.page} hidden={phase!=='ready'}/>
   {busy&&<div className={styles.state} role="status"><RefreshCw className={styles.spin} size={26}/><span>{phase==='loading'?'PDF hazırlanıyor…':'Sayfa görüntüleniyor…'}</span></div>}
   {phase==='error'&&<div className={styles.state} role="alert"><FileWarning size={33}/><strong>Önizleme açılamadı</strong><p>{error}</p><button type="button" className={styles.retry} onClick={()=>setAttempt(a=>a+1)}><RefreshCw size={16}/> Tekrar dene</button></div>}
  </div>
 </div>
}
