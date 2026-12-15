(()=>{
'use strict';
const revision='1.0.6';
const prior=globalThis.__temporaryChatVaultInstance;
if(prior?.revision===revision)return;
prior?.dispose?.();
let enabled=false, routeKey=null, archiveId=null, last='', touched=false, changedAt=0, previousIds=new Set(), staleIds=new Set(), observedIds=new Set(), staleOrigin='', priorPath='', banner=null, timer=null, lastStatusAt=0, busy=null, disposed=false;
const send=data=>chrome.runtime.sendMessage(data);
function route(){
  const u=new URL(location.href);
  if(u.origin!=='https://chatgpt.com'||u.searchParams.get('temporary-chat')!=='true')return null;
  const m=u.pathname.match(/^\/c\/([a-z0-9-]{8,80})\/?$/i);
  return m?'c-'+m[1].toLowerCase():u.pathname==='/'?'draft':null;
}
function roleOf(node){
    const direct=node.getAttribute('data-message-author-role')||node.getAttribute('data-turn');
    if(direct==='user'||direct==='assistant')return direct;
    if(node.matches('[data-dil-response][data-dil-message-id]')||(node.matches('[data-dil-source-message-id][data-markdown-copy="contents"]')&&node.querySelector('[data-dil-response][data-dil-message-id]')))return 'assistant';
    const label=(node.getAttribute('aria-label')||node.querySelector('h5,h6,[role="heading"]')?.textContent||'').trim();
    if(/^(?:you said|you|شما گفتید|شما)[:：؟]?$/i.test(label))return 'user';
    if(/^(?:chatgpt said|chatgpt|دستیار|چت جی‌پی‌تی)[:：؟]?$/i.test(label))return 'assistant';
    return null;
  }
function collect(){
  const root=document.querySelector('main')||document;
  const nodes=[...document.querySelectorAll('[data-message-author-role="user"],[data-message-author-role="assistant"]')];
  for(const turn of root.querySelectorAll('[data-turn="user"],[data-turn="assistant"]')){
    if(!turn.matches('[data-message-author-role]')&&!turn.querySelector('[data-message-author-role="user"],[data-message-author-role="assistant"]'))nodes.push(turn);
  }
  for(const turn of root.querySelectorAll('article[data-testid^="conversation-turn-"],article[data-turn-id]')){
    if(roleOf(turn)&&!nodes.some(n=>n===turn||turn.contains(n)))nodes.push(turn);
  }

  // Current visible response wrappers: use the stable message ID and keep
  // only one copy when an outer wrapper contains the inner response element.
  const responseSelector='[data-dil-source-message-id][data-markdown-copy="contents"],[data-dil-response][data-dil-message-id]';
  for(const node of document.querySelectorAll(responseSelector)){
    const outer=node.closest('[data-dil-source-message-id][data-markdown-copy="contents"]');
    if(outer&&outer!==node)continue;
    if(!roleOf(node))continue;
    if(nodes.some(n=>n===node||n.contains?.(node)||node.contains?.(n)))continue;
    nodes.push(node);
  }
  nodes.sort((a,b)=>a===b?0:a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1);
  const list=[],seen=new Map();
  for(const [i,node] of nodes.entries()){
    if(node.getClientRects && node.getClientRects().length===0)continue;
    const role=roleOf(node);
    if(role!=='user'&&role!=='assistant')continue;
    const stable=node.getAttribute('data-message-id')||node.closest('[data-message-id]')?.getAttribute('data-message-id')||node.getAttribute('data-dil-source-message-id')||node.getAttribute('data-dil-message-id');
    const id=stable||node.closest('[data-testid^="conversation-turn-"]')?.getAttribute('data-testid')||role+':'+i;
    const body=node.matches('[data-message-author-role]')||node.matches(responseSelector)?node:node.querySelector('.markdown, .whitespace-pre-wrap, [data-message-content]')||node;
    const text=(body.innerText??body.textContent??'').trim();
    if(text){const existing=seen.get(id);if(!existing){const message={id,role,text,stable:!!stable};seen.set(id,message);list.push(message);}else if(existing.role===role&&node.matches(responseSelector)&&!existing.text.includes(text)){existing.text+='\n\n'+text;}}
  }
  return list;
}
function editor(){return document.querySelector('#prompt-textarea')||document.querySelector('textarea[data-testid="prompt-textarea"]');}
function draft(){const node=editor();return node?(node.value??node.innerText??node.textContent??''):'';}
function notice(text,kind='ok'){
  if(!document.body||!routeKey||disposed)return;
  if(!banner){
    banner=document.createElement('div');banner.setAttribute('role','status');
    banner.setAttribute('data-tcv-notice','1');
    Object.assign(banner.style,{position:'fixed',bottom:'12px',left:'12px',zIndex:'2147483646',font:'12px system-ui',padding:'8px 12px',borderRadius:'8px',color:'#fff',pointerEvents:'none',maxWidth:'75vw',direction:'rtl'});
    document.body.append(banner);
  }
  const color=kind==='error'?'#9f1239':kind==='wait'?'#334155':'#115e59';
  if(banner.style.backgroundColor!==color)banner.style.background=color;
  if(banner.textContent!==text)banner.textContent=text;
}
function clearNotice(){banner?.remove();banner=null;}
function checkRoute(){
  const next=route(),path=location.pathname;
  if(next===routeKey&&path===priorPath)return false;
  if(priorPath.startsWith('/c/')&&priorPath!==path){
    staleOrigin=priorPath;staleIds=new Set([...previousIds,...observedIds]);
  }
  if(path===staleOrigin){staleIds.clear();staleOrigin='';}
  priorPath=path;routeKey=next;archiveId=next==='draft'?'d-'+crypto.randomUUID():next;
  previousIds=new Set();observedIds=new Set();last='';touched=false;changedAt=Date.now();clearNotice();return true;
}
async function status(){
  checkRoute();
  if(!routeKey||disposed){enabled=false;clearNotice();return {ok:false,reason:'مسیر چت موقت نیست.'};}
  const url=location.href;
  try{
    const r=await send({type:'status',url});
    if(url!==location.href||disposed)return {ok:false,reason:'مسیر تغییر کرد.'};
    enabled=!!(r?.ok&&r.enabled);
    if(!enabled){
      if(r?.reason||!r?.ok)notice(r?.reason||r?.error||'خطای ارتباط با افزونه','error');else clearNotice();
    }else if(!banner)notice('صندوق محلی فعال · در انتظار ذخیره','wait');
    return {ok:enabled,reason:r?.reason||r?.error||(!enabled?'ضبط غیرفعال است.':'')};
  }catch(e){enabled=false;notice('ارتباط با افزونه برقرار نیست.','error');return {ok:false,reason:String(e.message||e)};}
}
const result=(ok,reason='',visible=0,count=0)=>({revision,ok,reason,visible,count});
async function captureImpl(force){
  if(disposed)return result(false,'اسکریپت متوقف است.');
  if(checkRoute()||!enabled){const r=await status();if(!r.ok)return result(false,r.reason);}
  if(!routeKey)return result(false,'مسیر چت موقت نیست.');
  if(!force&&Date.now()-changedAt<650)return result(false,'در انتظار آماده شدن صفحه.');
  const all=collect(),stableIds=all.filter(m=>m.stable).map(m=>m.id);
  if(routeKey!=='draft'&&staleIds.size&&stableIds.some(id=>staleIds.has(id)))return result(false,'در انتظار تغییر محتوای مکالمه.',all.length);
  if(routeKey!=='draft'&&all.length){staleIds.clear();staleOrigin='';}
  observedIds=new Set(stableIds);
  const messages=routeKey==='draft'?[]:all.map(({id,role,text})=>({id,role,text}));
  const userCount=messages.filter(m=>m.role==='user').length,assistantCount=messages.length-userCount;
  const summary='کاربر: '+userCount+' | ChatGPT: '+assistantCount;
  const partial=assistantCount>0&&userCount===0;
  const currentDraft=routeKey==='draft'&&!touched?'':draft();
  if(!messages.length&&!currentDraft&&!touched){
    notice('ضبط فعال است · هنوز پیامی شناسایی نشده','wait');
    return result(false,'پیام شناسایی نشد | role='+document.querySelectorAll('[data-message-author-role]').length+' | turn='+document.querySelectorAll('[data-turn]').length+' | article='+document.querySelectorAll('article[data-testid^="conversation-turn-"],article[data-turn-id]').length+' | response='+document.querySelectorAll('[data-dil-source-message-id][data-markdown-copy="contents"],[data-dil-response][data-dil-message-id]').length,0);
  }
  const id=archiveId,url=location.href,p={type:'capture',id,url,messages,draft:currentDraft,draftTouched:touched};
  const json=JSON.stringify(p);
  if(!force&&json===last)return result(true,'بدون تغییر · '+summary+(partial?' · فقط پاسخ‌ها شناسایی شدند':''),messages.length,messages.length);
  try{
    const r=await send(p);
    if(archiveId!==id||location.href!==url||disposed)return result(false,'مسیر تغییر کرد.',messages.length);
    if(!r?.ok){const reason=r?.error||'خطای ناشناخته';notice('خطای ذخیره: '+reason,'error');return result(false,reason,messages.length);}
    if(!r.enabled){enabled=false;clearNotice();return result(false,'ضبط غیرفعال است.',messages.length);}
    if(r.saved||r.unchanged){
      last=json;previousIds=new Set(stableIds);
      const n=r.count||0;
      if(n||currentDraft||r.saved){notice('ذخیره محلی تأیید شد · '+n+' پیام'+(partial?' · فقط پاسخ‌ها شناسایی شدند':''),partial?'wait':'ok');return result(true,'ثبت تأیید شد · '+summary+(partial?' · فقط پاسخ‌ها شناسایی شدند':''),messages.length,n);}
    }
    return result(false,'داده‌ای برای ثبت وجود ندارد.',messages.length);
  }catch(e){if(archiveId===id)notice('ذخیره جدید تأیید نشد','error');return result(false,String(e.message||e),messages.length);}
}
function capture(force=false){
  if(busy)return force?busy.then(()=>capture(true)):busy;
  busy=captureImpl(force).catch(e=>{notice('خطای ضبط: '+e.message,'error');return result(false,String(e.message||e));}).finally(()=>{busy=null;});
  return busy;
}
function tick(){
  if(disposed)return;
  const changed=checkRoute();
  if(changed||Date.now()-lastStatusAt>5000){lastStatusAt=Date.now();void status().then(r=>{if(r.ok)void capture();});}
  else if(enabled&&routeKey)void capture();
}
function onInput(e){if(enabled&&editor()?.contains(e.target)){touched=true;clearTimeout(timer);timer=setTimeout(()=>{timer=null;void capture();},100);}}
function onVisibility(){if(document.visibilityState==='hidden')void capture(true);}
function onHide(){void capture(true);}
function onMessage(m,s,respond){
  if(m?.type==='vault-probe'){respond({revision});return;}
  if(m?.type==='settings-changed'){respond({revision});void status().then(r=>{if(r.ok)void capture();});return;}
  if(m?.type==='vault-capture-now'){void status().then(r=>r.ok?capture(true):result(false,r.reason)).then(respond,e=>respond(result(false,String(e.message||e))));return true;}
}
document.querySelectorAll('[data-tcv-notice="1"]').forEach(n=>n.remove());
document.addEventListener('input',onInput,true);
document.addEventListener('visibilitychange',onVisibility,true);
window.addEventListener('pagehide',onHide,true);
chrome.runtime.onMessage.addListener(onMessage);
const observer=new MutationObserver(()=>{if(!enabled||!routeKey||timer||disposed)return;timer=setTimeout(()=>{timer=null;void capture();},250);});
observer.observe(document.body||document.documentElement,{subtree:true,childList:true,characterData:true});
const interval=setInterval(tick,650);
globalThis.__temporaryChatVaultInstance={revision,dispose(){
  disposed=true;clearInterval(interval);clearTimeout(timer);observer.disconnect();clearNotice();
  document.removeEventListener('input',onInput,true);document.removeEventListener('visibilitychange',onVisibility,true);window.removeEventListener('pagehide',onHide,true);
  try{chrome.runtime.onMessage.removeListener(onMessage);}catch{}
}};
void status().then(r=>{if(r.ok)void capture();});
})();