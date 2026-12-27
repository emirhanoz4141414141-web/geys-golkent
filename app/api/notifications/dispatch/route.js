import {createClient} from '@supabase/supabase-js'
import webpush from 'web-push'
import {timingSafeEqual} from 'node:crypto'
import {isPushEndpoint,makePushPayload,resultForError} from '../../../lib/notificationProtocol.mjs'

export const runtime='nodejs'
export const dynamic='force-dynamic'
export const maxDuration=60

const secureEqual=(a,b)=>{
 const x=Buffer.from(a||''),y=Buffer.from(b||'')
 return x.length===y.length&&x.length>0&&timingSafeEqual(x,y)
}

export async function GET(request){
 // A public URL is not an authorization grant. Preview does not dispatch live notifications.
 if(!process.env.CRON_SECRET||!secureEqual(request.headers.get('authorization'),'Bearer '+process.env.CRON_SECRET))
  return Response.json({error:'Unauthorized'},{status:401})
 if(process.env.EG_NOTIFICATION_PUSH_ENABLED!=='1'||process.env.VERCEL_ENV==='preview')
  return Response.json({enabled:false})
 const {NEXT_PUBLIC_SUPABASE_URL:url,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:key,NOTIFICATION_WORKER_SECRET:workerSecret,NEXT_PUBLIC_VAPID_PUBLIC_KEY:pub,VAPID_PRIVATE_KEY:priv,VAPID_SUBJECT:subject}=process.env
 if(!url||!key||!workerSecret||!pub||!priv||!subject)return Response.json({error:'Notification configuration incomplete'},{status:503})
 try{webpush.setVapidDetails(subject,pub,priv)}catch{return Response.json({error:'Invalid VAPID configuration'},{status:503})}
 const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})
 const {data:jobs,error}=await db.rpc('notification_worker_claim',{p_secret:workerSecret,p_limit:40})
 if(error)return Response.json({error:'Queue unavailable'},{status:503})
 const totals={sent:0,retry:0,failed:0,cancelled:0,gone:0,unrecorded:0}
 async function processJob(job){
   // The lease is checked again right before contacting the push service.
   const {data:row,error:readError}=await db.rpc('notification_worker_payload',{p_secret:workerSecret,p_id:job.id,p_lease:job.lease})
   if(readError){totals.unrecorded++;return}
   let result={outcome:'cancelled',code:'revoked'}
   if(row){
    if(!isPushEndpoint(row.endpoint))result={outcome:'failed',code:'invalid_endpoint'}
    else{
     try{
      const payload=makePushPayload(row)
      await webpush.sendNotification({endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth_key}},
       JSON.stringify(payload),{TTL:300,urgency:row.priority==='normal'?'normal':'high',timeout:6000,topic:row.notice_id.replaceAll('-','')})
      result={outcome:'sent',code:'accepted'}
     }catch(e){result=resultForError(e)}
    }
   }
   const {error:finishError}=await db.rpc('notification_worker_finish',{p_secret:workerSecret,p_id:job.id,p_lease:job.lease,p_outcome:result.outcome,p_code:result.code})
   if(finishError)totals.unrecorded++
   else totals[result.outcome]++
 }
 // Limit provider concurrency and never log endpoints/keys or message contents.
 for(let i=0;i<(jobs||[]).length;i+=10)await Promise.all(jobs.slice(i,i+10).map(processJob))
 return Response.json(totals,{status:totals.unrecorded?503:200})
}
