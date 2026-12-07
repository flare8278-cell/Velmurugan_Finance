import {createClient} from 'npm:@supabase/supabase-js@2.119.0';
import nodemailer from 'npm:nodemailer@10.6.1';

const url=Deno.env.get('SUPABASE_URL')!;
const serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const anonKey=Deno.env.get('SUPABASE_ANON_KEY')!;
const gmailUser=Deno.env.get('GMAIL_SMTP_USER')?.trim();
const gmailPassword=Deno.env.get('GMAIL_SMTP_APP_PASSWORD')?.replace(/\s/g,'');
const hasGmail=Boolean(gmailUser&&gmailPassword);
function makeGmailTransport(){
 if(!hasGmail)return null;
 return nodemailer.createTransport({
  host:'smtp.gmail.com',port:465,secure:true,
  auth:{user:gmailUser!,pass:gmailPassword!},
  connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,
 });
}
const admin=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
const allowed=new Set((Deno.env.get('ALLOWED_ORIGINS')||'https://velmurugan-finance.flare8278.workers.dev,http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:4173').split(',').map(s=>s.trim()).filter(Boolean));
const hex=(bytes:ArrayBuffer)=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const hash=async(value:string)=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
const isUuid=(value:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const decodeJwtPayload=(jwt:string)=>{const part=jwt.split('.')[1];if(!part)throw new Error('Missing JWT payload');const padded=part.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(part.length/4)*4,'=');return JSON.parse(atob(padded))};
class ApiError extends Error{constructor(message:string,public status=400){super(message)}}
function text(value:unknown,max=200){if(typeof value!=='string'||value.length>max)throw new ApiError('Invalid text input');return value.trim()}
function password(value:unknown){if(typeof value!=='string'||value.length<12||value.length>128)throw new ApiError('Use a password of 12–128 characters');return value}
function envelope(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))throw new ApiError('Invalid encrypted record',400);
 const e=value as Record<string,unknown>;
 if(e.v!==1||typeof e.ciphertext!=='string'||e.ciphertext.length<20||e.ciphertext.length>150000||typeof e.iv!=='string'||e.iv.length!==16){
  throw new ApiError('Invalid encrypted record',400);
 }
 return value;
}
function clientIp(req:Request){
 const cfIp=req.headers.get('cf-connecting-ip')?.trim();
 if(cfIp)return cfIp;
 const realIp=req.headers.get('x-real-ip')?.trim();
 if(realIp)return realIp;
 const forwarded=req.headers.get('x-forwarded-for')?.split(',').map(s=>s.trim()).filter(Boolean)||[];
 return forwarded.length?forwarded[forwarded.length-1]:'unknown';
}
async function rpc(name:string,args:Record<string,unknown>){const {data,error}=await admin.rpc(name,args);if(error)throw new ApiError(error.message);return data}
async function limit(key:string,count=10,seconds=600){const k=await hash(serviceKey+':'+key);if(!await rpc('finance_service_rate_limit',{p_key:k,p_limit:count,p_window_seconds:seconds}))throw new ApiError('Too many attempts. Try again later.',429)}
async function identity(req:Request){
 const token=req.headers.get('Authorization')?.replace(/^Bearer\s+/i,'');
 if(!token)throw new ApiError('Sign in required',401);
 const {data,error}=await admin.auth.getUser(token);
 if(error||!data.user)throw new ApiError('Session expired. Sign in again.',401);
 let claims;try{claims=decodeJwtPayload(token)}catch{throw new ApiError('Invalid session',401)}
 const session=claims.session_id;if(typeof session!=='string'||!isUuid(session))throw new ApiError('Invalid session',401);
 const ctx=await rpc('finance_service_context',{p_user:data.user.id,p_session:session});
 if(!ctx?.active||!ctx.session_live||(ctx.role==='client'&&!ctx.client_active))throw new ApiError('Account disabled or not linked',403);
 return {token,user:data.user,session,ctx};
}
async function verifiedOwner(req:Request){const i=await identity(req);if(i.ctx.role!=='owner'||!i.ctx.verified)throw new ApiError('Owner email verification required',403);return i}
function sessionResult(session:any){return {session:{access_token:session.access_token,refresh_token:session.refresh_token,expires_in:session.expires_in,expires_at:session.expires_at,token_type:session.token_type}}}

Deno.serve(async req=>{
 const origin=req.headers.get('origin');
 const headers:Record<string,string>={'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, GET, OPTIONS'};
 if(origin&&allowed.has(origin))headers['Access-Control-Allow-Origin']=origin;
 const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
 if(origin&&!allowed.has(origin))return respond({error:'Origin not allowed'},403);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method==='GET')return respond({service:'finance-api',email_delivery_configured:Boolean(hasGmail||(Deno.env.get('RESEND_API_KEY')&&Deno.env.get('MAIL_FROM')))});
 if(req.method!=='POST')return respond({error:'Method not allowed'},405);
 try{
  if(Number(req.headers.get('content-length')||0)>250000)throw new ApiError('Request too large',413);
  const ip=clientIp(req);
  await limit('ip:'+ip,60,600);
  const raw=await req.text();if(raw.length>250000)throw new ApiError('Request too large',413);
  let parsed:unknown;
  try{parsed=JSON.parse(raw)}catch{throw new ApiError('Invalid request payload',400)}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new ApiError('Invalid request payload',400);
  const body=parsed as Record<string,unknown>;const action=text(body.action,50);
  if(action==='bootstrap'){
   const token=text(body.token,200),pw=password(body.password);
   const email=await rpc('finance_service_bootstrap_check',{p_token_hash:await hash(token)});
   const {data,error}=await admin.auth.admin.createUser({email,password:pw,email_confirm:true});
   if(error||!data.user)throw new ApiError('Owner account setup failed');
   try{await rpc('finance_service_finish_bootstrap',{p_user:data.user.id})}catch(error){await admin.auth.admin.deleteUser(data.user.id);throw error}
   return respond({ok:true});
  }
  if(action==='owner-login'||action==='client-login'){
   let email='';
   if(action==='owner-login'){
    email=text(body.email,254).toLowerCase();await limit('owner-login:'+email,10,900);
   }else{
    const code=text(body.customer_id,50).toUpperCase();await limit('client-login:'+code,10,900);
    if(!/^[A-Z0-9-]{3,30}$/.test(code))throw new ApiError('Invalid login details',401);
    const mapped=await rpc('finance_service_client_identity',{p_code:code});
    if(!mapped?.email){await new Promise(r=>setTimeout(r,300));throw new ApiError('Invalid login details',401)}
    email=mapped.email;
   }
   const pw=typeof body.password==='string'?body.password:'';
   const client=createClient(url,anonKey,{auth:{persistSession:false,autoRefreshToken:false}});
   const {data,error}=await client.auth.signInWithPassword({email,password:pw});
   if(error||!data.session)throw new ApiError('Invalid login details',401);
   if(action==='owner-login'){
    const {data:profile,error:profileError}=await admin.from('finance_profiles')
     .select('role,active').eq('user_id',data.user.id).maybeSingle();
    if(profileError||profile?.role!=='owner'||!profile.active){
     await admin.auth.admin.signOut(data.session.access_token,'local').catch(()=>{});
     throw new ApiError('Invalid login details',401);
    }
   }
   return respond(sessionResult(data.session));
  }
  if(action==='send-code'){
   const i=await identity(req);if(i.ctx.role!=='owner')throw new ApiError('Owner account required',403);
   const key=Deno.env.get('RESEND_API_KEY'),from=Deno.env.get('MAIL_FROM');
   const hasResend=Boolean(key&&from);
   if(!hasGmail&&!hasResend)throw new ApiError('Verification email is not configured. Ask the owner to configure the email sender.',503);
   await limit('send-code:'+i.user.id,10,3600);
   const id=crypto.randomUUID(),random=new Uint32Array(1);let value:number;
   do{crypto.getRandomValues(random);value=random[0]}while(value>=4294000000);
   const code=String(value%1000000).padStart(6,'0');
   await rpc('finance_service_issue_code',{p_user:i.user.id,p_session:i.session,p_id:id,p_hash:await hash(serviceKey+':'+id+':'+code)});
   const message={to:i.user.email,subject:'Velmurugan Capital — verification code',text:'Your Velmurugan Capital sign-in code is '+code+'. It expires in 10 minutes. Do not share it.'};
   let delivered=false;
   if(hasGmail){
    const transport=makeGmailTransport();
    try{
     await transport!.sendMail({...message,from:{name:'Velmurugan Capital',address:gmailUser!}});
     delivered=true;
    }catch(err){
     const e=err as {code?:unknown;responseCode?:unknown;message?:unknown};
     console.error('send-code gmail failed',String(e?.code||''),String(e?.responseCode||''),String(e?.message||''));
    }finally{
     try{transport?.close();}catch{}
    }
   }
   if(!delivered&&hasResend){
    try{
     const mail=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':id},body:JSON.stringify({...message,from})});
     if(!mail.ok)throw new Error('Resend HTTP '+mail.status);
     delivered=true;
    }catch(err){
     console.error('send-code resend failed',err instanceof Error?err.message:'unknown');
    }
   }
   if(!delivered){
    await rpc('finance_service_abort_code',{p_user:i.user.id,p_session:i.session,p_id:id}).catch(()=>{});
    throw new ApiError('Email delivery failed. Try again after one minute.',502);
   }
   return respond({challenge_id:id,expires_in:600});
  }
  if(action==='verify-code'){
   const i=await identity(req);if(i.ctx.role!=='owner')throw new ApiError('Owner account required',403);
   await limit('verify-code:'+i.user.id,15,900);
   const id=text(body.challenge_id,60),code=text(body.code,20);
   if(!isUuid(id))throw new ApiError('Invalid verification challenge',400);
   if(!/^\d{6}$/.test(code))throw new ApiError('Enter the six-digit code');
   const verify=body.trusted_device===true?'finance_service_verify_trusted_code':'finance_service_verify_code';
   const ok=await rpc(verify,{p_user:i.user.id,p_session:i.session,p_id:id,p_hash:await hash(serviceKey+':'+id+':'+code)});
   if(!ok)throw new ApiError('Code is incorrect, expired or already used',401);
   return respond({ok:true});
  }
  if(action==='create-owner'){
   const i=await verifiedOwner(req);
   if(!i.ctx.is_primary)throw new ApiError('Only the primary administrator can create financer accounts.',403);
   const email=text(body.email,254).toLowerCase(),pw=password(body.password);
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new ApiError('Enter a valid administrator email');
   await limit('create-owner:'+i.user.id,5,3600);
   const {data,error}=await admin.auth.admin.createUser({email,password:pw,email_confirm:true});
   if(error||!data.user)throw new ApiError('Could not create the administrator. Check whether the email is already in use.');
   const {error:profileError}=await admin.from('finance_profiles').insert({user_id:data.user.id,role:'owner',active:true});
   if(profileError){
    await admin.auth.admin.deleteUser(data.user.id);
    throw new ApiError('Could not activate the administrator account.',502);
   }
   await rpc('finance_service_audit_owner_created',{p_actor:i.user.id,p_new_owner:data.user.id,p_email:email});
   return respond({ok:true});
  }
  if(action==='reset-owner-password'){
   const i=await verifiedOwner(req);
   if(!i.ctx.is_primary)throw new ApiError('Only the primary administrator can reset co-financer passwords.',403);
   const targetId=text(body.user_id,50),pw=password(body.password);
   if(!isUuid(targetId))throw new ApiError('Invalid financer ID',400);
   if(targetId===i.user.id)throw new ApiError('Cannot reset your own primary administrator password here.',400);
   await limit('reset-owner-password:'+i.user.id,10,3600);
   const target=await rpc('finance_service_prepare_owner_password_reset',{p_actor:i.user.id,p_session:i.session,p_target:targetId}) as {email?:string};
   if(!target?.email)throw new ApiError('Financer account not found',404);
   const {error}=await admin.auth.admin.updateUserById(targetId,{password:pw});
   if(error)throw new ApiError('Could not update the co-financer password. Please try again.',502);
   const clearLimitKey=await hash(serviceKey+':owner-login:'+target.email.toLowerCase());
   await rpc('finance_service_finish_owner_password_reset',{p_actor:i.user.id,p_session:i.session,p_target:targetId,p_login_limit_key:clearLimitKey});
   return respond({ok:true,email:target.email});
  }
  if(action==='provision-client'){
   const i=await verifiedOwner(req);const clientId=text(body.client_id,50),pw=password(body.password),sealed=envelope(body.envelope);
   if(!isUuid(clientId))throw new ApiError('Invalid client ID',400);
   const {data:record,error:readError}=await admin.from('finance_clients').select('id,customer_code,auth_user_id,active').eq('id',clientId).single();
   if(readError||!record||!record.active||record.auth_user_id)throw new ApiError('Choose an active client without a login');
   const email='client.'+crypto.randomUUID()+'@clients.velmurugan.invalid';
   const {data,error}=await admin.auth.admin.createUser({email,password:pw,email_confirm:true});
   if(error||!data.user)throw new ApiError('Could not create client login');
   try{await rpc('finance_service_link_client',{p_owner:i.user.id,p_session:i.session,p_client:clientId,p_user:data.user.id,p_envelope:sealed})}
   catch(error){await admin.auth.admin.deleteUser(data.user.id);throw error}
   return respond({ok:true,customer_id:record.customer_code});
  }
  if(action==='reset-client-password'){
   const i=await verifiedOwner(req);const id=text(body.client_id,50),pw=password(body.password),sealed=envelope(body.envelope);
   if(!isUuid(id))throw new ApiError('Invalid client ID',400);
   const {data:record,error}=await admin.from('finance_clients').select('auth_user_id').eq('id',id).single();
   if(error||!record?.auth_user_id)throw new ApiError('Client login not found');
   // Disable access and stage ciphertext before updating Auth. A partial failure stays
   // disabled; retry safely rather than showing an unconfirmed password as current.
   await rpc('finance_service_reset_client',{p_owner:i.user.id,p_session:i.session,p_client:id,p_envelope:sealed});
   const changed=await admin.auth.admin.updateUserById(record.auth_user_id,{password:pw});
   if(changed.error)throw new ApiError('Password update failed. Client access is temporarily disabled; retry the reset.',502);
   await rpc('finance_service_finish_client_reset',{p_owner:i.user.id,p_session:i.session,p_client:id});
   return respond({ok:true});
  }
  return respond({error:'Unknown operation'},404);
 }catch(error){
  if(error instanceof ApiError)return respond({error:error.message},error.status);
  return respond({error:'Unable to complete the request. Please try again.'},500);
 }
});
