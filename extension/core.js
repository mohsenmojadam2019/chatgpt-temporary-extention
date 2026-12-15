export const FORMAT = 1;
export const CORE_REVISION = '1.0.4';
export function workerMatches(status){return status?.coreRevision===CORE_REVISION;}
export const enc = new TextEncoder();
const dec = new TextDecoder();
export function route(raw) {
  try {
    const u = new URL(raw);
    if(u.origin !== 'https://chatgpt.com' || u.searchParams.get('temporary-chat') !== 'true') return null;
    const m = u.pathname.match(/^\/c\/([a-z0-9-]{8,80})\/?$/i);
    if(m) return 'c-'+m[1].toLowerCase();
    if(u.pathname === '/') return 'draft';
  } catch {}
  return null;
}
// The sender document URL can lag behind SPA history navigation. Trust its
// origin, but require the current browser tab route and the claimed route to match.
export function captureRoute(sender,currentUrl,claimedUrl){
  try{
    if(sender?.frameId!==0||!Number.isInteger(sender.tab?.id))return null;
    if(sender.documentLifecycle&&sender.documentLifecycle!=='active')return null;
    if(new URL(sender.url).origin!=='https://chatgpt.com')return null;
    const current=route(currentUrl);
    return current&&current===route(claimedUrl)?current:null;
  }catch{return null;}
}
export function b64(bytes) {
  let s=''; for(let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192)); return btoa(s);
}
export function unb64(s) { return Uint8Array.from(atob(s),x=>x.charCodeAt(0)); }
export function randomSalt(){return b64(crypto.getRandomValues(new Uint8Array(16)));}
export function normalizePassphrase(value) {
  if(typeof value==='string'){
    if(value.length>=12)return value;
    if(value.length===4){
      const pin=value.replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x06f0)).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x0660));
      if(/^[0-9]{4}$/.test(pin))return pin;
    }
  }
  throw Error('یک PIN چهاررقمی یا عبارت رمز حداقل ۱۲ کاراکتری وارد کنید.');
}
export async function derive(passphrase,salt) {
  passphrase=normalizePassphrase(passphrase);
  const raw=await crypto.subtle.importKey('raw',enc.encode(passphrase),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt:unb64(salt),iterations:600000,hash:'SHA-256'},raw,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export function validId(id){return typeof id==='string' && /^(?:c-[a-z0-9-]{8,80}|d-[a-f0-9-]{36})$/i.test(id);}
export async function seal(value,key,salt){
  if(!validId(value.id)) throw Error('Invalid archive ID');
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode('TCV1:'+value.id)},key,enc.encode(JSON.stringify(value)));
  return {version:FORMAT,id:value.id,salt,iv:b64(iv),ciphertext:b64(new Uint8Array(ct)),updatedAt:value.updatedAt,count:value.messages.length};
}
export async function open(record,key){
  if(record?.version!==FORMAT||!validId(record.id)||typeof record.ciphertext!=='string'||typeof record.iv!=='string') throw Error('Invalid archive');
  try {
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(record.iv),additionalData:enc.encode('TCV1:'+record.id)},key,unb64(record.ciphertext));
    const value=JSON.parse(dec.decode(plain));
    if(value.id!==record.id||!Array.isArray(value.messages)||!Array.isArray(value.drafts)) throw Error('Invalid payload');
    return value;
  }catch{throw Error('رمز اشتباه است یا فایل آرشیو آسیب دیده است.');}
}
export function validateCapture(p){
  if(!Array.isArray(p.messages)||p.messages.length>10000||typeof p.draft!=='string'||p.draft.length>2000000||typeof p.draftTouched!=='boolean') throw Error('Capture exceeds safe limits');
  let size=p.draft.length;
  const messages=p.messages.map(m=>{
    if(!m||!['user','assistant'].includes(m.role)||typeof m.text!=='string'||typeof m.id!=='string'||m.id.length>200) throw Error('Invalid message');
    size+=m.text.length; return {id:m.id,role:m.role,text:m.text};
  }).filter(m=>m.text.trim());
  if(size>24000000) throw Error('Capture exceeds 24M character limit; existing archive kept');
  return {...p,messages};
}
export function merge(previous,p,now=Date.now()){
  const out=previous?structuredClone(previous):{id:p.id,createdAt:now,updatedAt:now,messages:[],drafts:[],draft:'',title:''};
  const known=new Map(out.messages.map((m,i)=>[m.id,i]));
  for(const incoming of p.messages){
    const i=known.get(incoming.id);
    if(i===undefined){known.set(incoming.id,out.messages.length);out.messages.push({...incoming,versions:[]});continue;}
    const old=out.messages[i];
    if(old.role!==incoming.role) continue;
    if(old.text===incoming.text||old.text.startsWith(incoming.text)) continue;
    if(!incoming.text.startsWith(old.text)){
      old.versions??=[];
      if(!old.versions.includes(old.text))old.versions.push(old.text);
    }
    old.text=incoming.text;
  }
  if(p.draftTouched||p.draft){
    if(out.draft!==p.draft&&out.draft&&!p.draft.startsWith(out.draft)&&!out.drafts.includes(out.draft))out.drafts.push(out.draft);
    out.draft=p.draft;
  }else if(previous&&p.messages.length>previous.messages.length){
    if(out.draft&&!out.drafts.includes(out.draft))out.drafts.push(out.draft);
    out.draft='';
  }
  out.title=out.messages.find(m=>m.role==='user')?.text.slice(0,100)||out.draft.slice(0,100)||'بدون عنوان';
  if(previous && JSON.stringify({...out,updatedAt:0})===JSON.stringify({...previous,updatedAt:0}))return null;
  if(!out.messages.length&&!out.draft&&!out.drafts.length)return null;
  out.updatedAt=now;return out;
}
export function transcript(a){
  const blocks=a.messages.map(m=>(m.role==='user'?'User':'ChatGPT')+':\n'+m.text+(m.versions?.length?'\n\n[Previous revisions]\n'+m.versions.join('\n---\n'):''));
  if(a.draft)blocks.push('Unsent draft:\n'+a.draft);
  if(a.drafts.length)blocks.push('Previous drafts:\n'+a.drafts.join('\n---\n'));
  return blocks.join('\n\n---\n\n');
}
