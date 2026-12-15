import {CORE_REVISION,route,captureRoute,validId,derive,randomSalt,seal,open,merge,validateCapture} from './core.js';
import {read,write} from './db.js';
import {writeMirrorFile} from './mirror.js';
import {snapshotVisible} from './snapshot.js';
let queue=Promise.resolve(), mirrorQueue=Promise.resolve();
function enqueueMirror(){const next=mirrorQueue.catch(()=>{}).then(syncMirror);mirrorQueue=next;return next;}
function sequential(fn){const next=queue.catch(()=>{}).then(fn);queue=next;return next;}
const meta=()=>read('meta','settings');
const authorizedUI=s=>!s.tab?.url?.startsWith('https://chatgpt.com/')&&s.url?.startsWith(chrome.runtime.getURL(''));
async function activeRoute(m,s){
  if(!s.tab||!Number.isInteger(s.tab.id))return null;
  try{
    const tab=await chrome.tabs.get(s.tab.id);
    return captureRoute(s,tab.url,m.url);
  }catch{return null;}
}
async function deadline(task,ms=4000){let timer;try{return await Promise.race([task,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('مهلت پاسخ اسکریپت تمام شد.')),ms);})]);}finally{clearTimeout(timer);}}
async function ensureContent(tab){
  let reply;
  try{reply=await deadline(chrome.tabs.sendMessage(tab.id,{type:'vault-probe'}));}
  catch{}
  if(reply?.revision===CORE_REVISION)return reply;
  await deadline(chrome.scripting.executeScript({target:{tabId:tab.id},files:['content.js']}),8000);
  reply=await deadline(chrome.tabs.sendMessage(tab.id,{type:'vault-probe'}));
  if(reply?.revision!==CORE_REVISION)throw Error('اسکریپت ضبط به نسخه فعال متصل نشد.');
  return reply;
}
async function broadcast(enabled){
  const tabs=await chrome.tabs.query({url:'https://chatgpt.com/*'});
  await Promise.allSettled(tabs.filter(t=>t.id&&route(t.url)).map(async tab=>{
    if(enabled)await ensureContent(tab);
    await chrome.tabs.sendMessage(tab.id,{type:'settings-changed'});
  }));
}
// This operation must run outside the serialized write queue because a
// content script awaits capture acknowledgement before answering.
async function directSnapshot(tab){
  const expected=route(tab.url);
  if(!expected||expected==='draft')throw Error('تب موقت هنوز شناسه مکالمه ندارد.');
  const before=await chrome.tabs.get(tab.id);
  if(route(before.url)!==expected)throw Error('مسیر مکالمه تغییر کرد.');
  const injected=await deadline(chrome.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},func:snapshotVisible,args:[expected]}),8000);
  const p=injected.find(x=>x.frameId===0)?.result;
  if(!p?.ok)throw Error(p?.reason||'داده از صفحه دریافت نشد.');
  if(route(p.url)!==expected||p.id!==expected)throw Error('شناسه مکالمه معتبر نیست.');
  if(!p.messages.length&&!p.draft)throw Error('هیچ پیام قابل مشاهده‌ای شناسایی نشد. '+(p.diagnostics||''));
  const after=await chrome.tabs.get(tab.id);
  if(route(after.url)!==expected)throw Error('مسیر مکالمه هنگام ثبت تغییر کرد.');
  const saved=await sequential(async()=>{
    const latest=await chrome.tabs.get(tab.id);
    if(route(latest.url)!==expected)throw Error('مسیر مکالمه هنگام ثبت تغییر کرد.');
    return saveSnapshot(expected,p);
  });
  const users=p.messages.filter(m=>m.role==='user').length,assistants=p.messages.length-users;
  return {ok:!!saved.enabled&&(saved.saved||saved.unchanged)&&!!(saved.count||p.draft),reason:'ثبت مستقیم محلی · کاربر: '+users+' | ChatGPT: '+assistants+(assistants&&!users?' · فقط پاسخ‌ها شناسایی شدند':''),visible:p.messages.length,count:saved.count||0};
}
let scanning=null;
function scanOnce(){
  if(!scanning)scanning=scanTabs().finally(()=>{scanning=null;});
  return scanning;
}
async function scanTabs(){
  const settings=await meta();
  if(!settings?.enabled)throw Error('ابتدا ضبط خودکار را فعال کنید.');
  const hasAccess=await chrome.permissions.contains({origins:['https://chatgpt.com/*']});
  const tabs=(await chrome.tabs.query({url:'https://chatgpt.com/*'})).filter(t=>t.id&&route(t.url));
  if(!hasAccess)return {siteAccess:false,tabs:tabs.map(tab=>({label:tab.title||'چت موقت',ok:false,reason:'مجوز دسترسی به سایت برقرار نیست.',visible:0,count:0}))};
  return {siteAccess:hasAccess,tabs:await Promise.all(tabs.map(async tab=>{
    const label=tab.title||'چت موقت';
    let original='';
    try{
      await ensureContent(tab);
      const result=await deadline(chrome.tabs.sendMessage(tab.id,{type:'vault-capture-now'}),8000);
      if(result?.revision===CORE_REVISION&&result.ok)return {label,ok:true,reason:result.reason||'',visible:result.visible||0,count:result.count||0};
      original=result?.reason||'پاسخ اسکریپت نامعتبر است.';
    }catch(e){original=String(e.message||e);}
    if(/در انتظار تغییر محتوای مکالمه|مسیر تغییر کرد|مسیر فعلی چت موقت تأیید نشد/.test(original))return {label,ok:false,reason:original,visible:0,count:0};
    try{return {label,...await directSnapshot(tab)};}
    catch(e){return {label,ok:false,reason:original+' | '+String(e.message||e),visible:0,count:0};}
  }))};
}
async function mirrorOne(record,folder){
  if(!folder)return;
  try{
    await writeMirrorFile(record,folder);
    await write('meta',{ok:true,at:Date.now()},'mirrorStatus');
  }catch(e){await write('meta',{ok:false,error:String(e.message||e),at:Date.now()},'mirrorStatus');}
}
async function capture(m,s){
  if(s.frameId!==0||!s.tab)throw Error('Unauthorized source');
  const from=await activeRoute(m,s);
  if(!from)throw Error('مسیر فعلی چت موقت تأیید نشد.');
  const id=from==='draft'?m.id:from;
  if(!validId(id)||(from==='draft'&&!id.startsWith('d-'))||id!==m.id)throw Error('Invalid chat identity');
  return saveSnapshot(id,m);
}
async function saveSnapshot(id,m){
  const settings=await meta();if(!settings?.enabled)return {enabled:false};
  const p=validateCapture({...m,id});
  const old=await read('archives',id);
  const oldPlain=old?await open(old,settings.key):null;
  const value=merge(oldPlain,p);
  if(!value)return {enabled:true,saved:false,unchanged:true,count:old?.count||0};
  const record=await seal(value,settings.key,settings.salt);
  await write('archives',record);
  // Notify only extension pages, never disclose transcript or key.
  void chrome.runtime.sendMessage({type:'vault-archive-changed'}).catch(()=>{});
  // Acknowledge durable IDB commit first; mirror is retried by alarms.
  return {enabled:true,saved:true,count:record.count,updatedAt:record.updatedAt};
}
async function syncMirror(){
  const config=await read('meta','folder');if(!config?.handle)return;
  const folder=config.handle, revisionKey='mirrored:'+config.id;
  try{if(await folder.queryPermission({mode:'readwrite'})!=='granted')throw Error('مجوز پوشه پشتیبان لازم است.');}
  catch(e){await write('meta',{ok:false,error:String(e.message||e),at:Date.now()},'mirrorStatus');return;}
  const all=await read('archives');
  const revisions=await read('meta',revisionKey)||{};
  for(const record of all){
    if(revisions[record.id]===record.iv)continue;
    await mirrorOne(record,folder);
    const status=await read('meta','mirrorStatus');
    if(!status?.ok)return;
    revisions[record.id]=record.iv;
    await write('meta',revisions,revisionKey);
  }
  await write('meta',{ok:true,at:Date.now(),count:all.length},'mirrorStatus');
}
async function handle(m,s){
  if(m?.type==='capture')return capture(m,s);
  if(m?.type==='status'&&s.tab&&!authorizedUI(s)){
    if(!await activeRoute(m,s))return {enabled:false,reason:'مسیر فعلی چت موقت تأیید نشد.'};
    const settings=await meta();return {enabled:!!settings?.enabled};
  }
  if(!authorizedUI(s))throw Error('Unauthorized request');
  const settings=await meta();
  switch(m?.type){
    case 'status':return {coreRevision:CORE_REVISION,enabled:!!settings?.enabled,configured:!!settings,folder:(await read('meta','folder'))?.handle?.name||'',mirror:await read('meta','mirrorStatus')||null};
    case 'setup':{
      if(settings)throw Error('Vault already exists');
      const salt=randomSalt(),key=await derive(m.passphrase,salt);
      await write('meta',{enabled:true,key,salt},'settings');await broadcast(true);return {enabled:true};
    }
    case 'toggle':
      if(!settings)throw Error('ابتدا صندوق را ایجاد کنید.');
      await write('meta',{...settings,enabled:m.enabled===true},'settings');await broadcast(m.enabled===true);return {enabled:m.enabled===true};
    case 'list':{
      if(!settings)return {archives:[]};
      const items=await read('archives'), archives=[];
      for(const r of items){try{const a=await open(r,settings.key);archives.push({id:a.id,title:a.title,count:a.messages.length,updatedAt:a.updatedAt,draft:!!a.draft});}catch{archives.push({id:r.id,title:'آرشیو نیازمند بررسی',count:r.count,updatedAt:r.updatedAt,damaged:true});}}
      return {archives:archives.sort((a,b)=>b.updatedAt-a.updatedAt)};
    }
    case 'read':{
      if(!settings||!validId(m.id))throw Error('Invalid archive');
      const r=await read('archives',m.id);if(!r)throw Error('Archive not found');
      return {archive:await open(r,settings.key)};
    }
    case 'export':return {records:await read('archives')};
    case 'import':{
      if(!Array.isArray(m.records)||!m.records.length||m.records.length>10000)throw Error('Invalid backup');
      const keys=new Map(),plain=[];
      for(const r of m.records){
        if(!keys.has(r.salt))keys.set(r.salt,await derive(m.passphrase,r.salt));
        plain.push(await open(r,keys.get(r.salt)));
      }
      let target=settings;
      if(!target){const salt=randomSalt();target={enabled:false,salt,key:await derive(m.passphrase,salt)};await write('meta',target,'settings');}
      let imported=0;
      for(const a of plain){
        const old=await read('archives',a.id);
        // Keep both versions on conflict, never overwrite a local archive during import.
        if(old){
          const existing=await open(old,target.key);
          if(JSON.stringify(existing)===JSON.stringify(a))continue;
          a.id='d-'+crypto.randomUUID();a.title='[واردشده] '+a.title;
        }
        await write('archives',await seal(a,target.key,target.salt));imported++;
      }
      return {imported};
    }
    case 'mirror-now':throw Error('Invalid mirror dispatch');
    default:throw Error('Unsupported request');
  }
}
chrome.runtime.onMessage.addListener((m,s,respond)=>{
  const task=m?.type==='scan-tabs'&&authorizedUI(s)?scanOnce():m?.type==='mirror-now'&&authorizedUI(s)?enqueueMirror().then(async()=>({mirror:await read('meta','mirrorStatus')||null})):sequential(()=>handle(m,s));
  task.then(r=>respond({ok:true,...r}),e=>respond({ok:false,error:String(e.message||e)}));return true;
});
chrome.alarms.onAlarm.addListener(a=>{if(a.name==='mirror'){enqueueMirror().catch(()=>{});void meta().then(s=>s?.enabled?scanOnce():null).catch(()=>{});}});
async function schedule(){try{if(!await chrome.alarms.get('mirror'))await chrome.alarms.create('mirror',{periodInMinutes:0.5});}catch{}}
chrome.runtime.onStartup.addListener(()=>{void schedule();void enqueueMirror().catch(()=>{});void meta().then(s=>s?.enabled?scanOnce():null).catch(()=>{});});
chrome.runtime.onInstalled.addListener(()=>{void schedule();void meta().then(s=>s?.enabled?scanOnce():null).catch(()=>{});});
schedule();
