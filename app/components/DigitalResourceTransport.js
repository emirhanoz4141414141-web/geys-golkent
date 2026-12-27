// Transfer large, private resources directly to Supabase Storage.
// No file or service-role key is sent through a Vercel function.
export const CHUNK_SIZE=6*1024*1024
export const STREAM_LIMIT=16*1024*1024
export const MEDIA_TTL=3600

function endpoint(supabase){
 const url=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL||supabase.supabaseUrl)
 if(/^[a-z0-9]+\.supabase\.co$/.test(url.hostname))url.hostname=url.hostname.replace('.supabase.co','.storage.supabase.co')
 url.pathname='/storage/v1/upload/resumable';url.search='';url.hash=''
 return url.href
}

export async function uploadResource(supabase,bucket,path,file,mime,onProgress,onCancel){
 if(file.size<=CHUNK_SIZE){
  onProgress(0,file.size)
  const result=await supabase.storage.from(bucket).upload(path,file,{contentType:mime,upsert:false,cacheControl:'0'})
  if(result.error)throw result.error
  onProgress(file.size,file.size)
  return
 }
 const {Upload}=await import('tus-js-client')
 const url=endpoint(supabase)
 const {data,error}=await supabase.auth.getSession()
 if(error||!data?.session?.access_token)throw new Error('Yükleme için tekrar giriş yapınız.')
 return new Promise((resolve,reject)=>{
  let settled=false,upload
  const finish=err=>{if(settled)return;settled=true;onCancel(null);if(err)reject(err);else resolve()}
  const cancel=()=>{if(settled)return;settled=true;onCancel(null);void upload.abort().catch(()=>{});reject(new Error('Yükleme durduruldu. Kaldığınız yerden devam etmek için yeniden Yükle düğmesine basabilirsiniz.'))}
  upload=new Upload(file,{
   endpoint:url,
   chunkSize:CHUNK_SIZE,
   retryDelays:[0,1000,3000,5000,10000,20000],
   headers:{authorization:'Bearer '+data.session.access_token,apikey:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||supabase.supabaseKey},
   async onBeforeRequest(req){
    const current=await supabase.auth.getSession()
    if(current.error||!current.data?.session?.access_token)throw new Error('Oturum sona erdi. Yeniden giriş yapınız.')
    req.setHeader('Authorization','Bearer '+current.data.session.access_token)
   },
   uploadDataDuringCreation:true,
   removeFingerprintOnSuccess:true,
   fingerprint:async()=>['golkent-digital-resource',url,bucket,path,file.size,file.lastModified].join(':'),
   metadata:{bucketName:bucket,objectName:path,contentType:mime,cacheControl:'0'},
   onProgress,
   onError:finish,
   onSuccess:()=>finish(null)
  })
  onCancel(cancel)
  upload.findPreviousUploads().then(previous=>{
   if(settled)return
   if(previous.length)upload.resumeFromPreviousUpload(previous[0])
   upload.start()
  }).catch(finish)
 })
}

export async function getMediaUrl(supabase,bucket,path){
 const {data,error}=await supabase.storage.from(bucket).createSignedUrl(path,MEDIA_TTL)
 if(error)throw error
 if(!data?.signedUrl)throw new Error('Güvenli görüntüleme bağlantısı oluşturulamadı.')
 return data.signedUrl
}

export async function streamDownload(supabase,bucket,path,fileName){
 const {data,error}=await supabase.storage.from(bucket).createSignedUrl(path,120,{download:fileName})
 if(error)throw error
 if(!data?.signedUrl)throw new Error('Güvenli indirme bağlantısı oluşturulamadı.')
 const a=document.createElement('a');a.href=data.signedUrl;a.download=fileName;a.rel='noreferrer';a.referrerPolicy='no-referrer'
 document.body.appendChild(a);a.click();a.remove()
}
