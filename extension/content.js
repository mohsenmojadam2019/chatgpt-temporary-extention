(()=>{
'use strict';
if(globalThis.__temporaryChatVaultLoaded)return;
globalThis.__temporaryChatVaultLoaded=true;
let enabled=false, routeKey=null, archiveId=null, last='', inFlight=false, touched=false, changedAt=0, previousIds=new Set(), staleIds=new Set(), observedIds=new Set(), banner=null, timer=null, dirty=true, lastStatusAt=0;
const send=data=>chrome.runtime.sendMessage(data);
function route(){
  const u=new URL(location.href);
  if(u.origin!=='https://chatgpt.com'||u.searchParams.get('temporary-chat')!=='true')return null;
  const m=u.pathname.match(/^\/c\/([a-z0-9-]{8,80})\/?$/i);
  return m?'c-'+m[1].toLowerCase():u.pathname==='/'?'draft':null;
}
function domIds(){return new Set([...document.querySelectorAll('[data-message-author-role]')].map(n=>n.getAttribute('data-message-id')||n.closest('[data-message-id]')?.getAttribute('data-message-id')).filter(Boolean));}
function readMessages(){
  const list=[], seen=new Set();
  for(const [i,node] of [...document.querySelectorAll('[data-message-author-role="user"],[data-message-author-role="assistant"]')].entries()){
    const role=node.getAttribute('data-message-author-role');
    const id=node.getAttribute('data-message-id')||node.closest('[data-message-id]')?.getAttribute('data-message-id')||node.closest('[data-testid^="conversation-turn-"]')?.getAttribute('data-testid')||role+':'+i;
    if(seen.has(id))continue;
    const text=(node.innerText??node.textContent??'').trim();
    if(text){seen.add(id);list.push({id,role,text});}
  }
  return list;
}
function editor(){return document.querySelector('#prompt-textarea')||document.querySelector('textarea[data-testid="prompt-textarea"]');}
function draft(){const node=editor();return node?(node.value??node.innerText??node.textContent??''):'';}
function notice(text,kind='ok'){
  if(!document.body)return;
  if(!banner){
    banner=document.createElement('div');banner.setAttribute('role','status');
    Object.assign(banner.style,{position:'fixed',bottom:'12px',left:'12px',zIndex:'2147483646',font:'12px system-ui',padding:'8px 12px',borderRadius:'8px',color:'#fff',pointerEvents:'none',maxWidth:'75vw',direction:'rtl'});
    document.body.append(banner);
  }
  banner.style.background=kind==='error'?'#9f1239':'#115e59';
  if(banner.textContent!==text)banner.textContent=text;
}
function clearNotice(){banner?.remove();banner=null;}
function checkRoute(){
  const next=route();if(next===routeKey)return false;
  const prior=routeKey;routeKey=next;archiveId=next==='draft'?'d-'+crypto.randomUUID():next;
  // Root -> assigned conversation is normal; unrelated routes must not inherit stale DOM.
  staleIds=next?(prior==='draft'?new Set(staleIds):new Set([...previousIds,...observedIds])):new Set();
  previousIds=new Set();last='';touched=false;changedAt=Date.now();dirty=true;clearNotice();return true;
}
async function status(){
  checkRoute();
  if(!routeKey){enabled=false;clearNotice();return;}
  try{const r=await send({type:'status'});enabled=!!(r?.ok&&r.enabled);if(!enabled)clearNotice();else if(!banner)notice('صندوق محلی فعال · در انتظار ذخیره');}
  catch{enabled=false;clearNotice();}
}
async function capture(force=false){
  if(checkRoute()){void status();if(!force)return;}
  if(!enabled||!routeKey||inFlight)return;
  if(!force&&Date.now()-changedAt<650)return;
  const visibleIds=domIds();
  if(staleIds.size&&[...visibleIds].some(id=>staleIds.has(id)))return;
  if(staleIds.size)staleIds.clear();
  // The unassigned root is draft-only; never associate a stale transcript with it.
  const messages=routeKey==='draft'?[]:readMessages(), currentDraft=routeKey==='draft'&&!touched?'':draft();
  if(staleIds.size&&messages.some(m=>staleIds.has(m.id)))return;
  if(messages.length)staleIds.clear();
  if(!messages.length&&!currentDraft&&!touched)return;
  const id=archiveId,url=location.href,p={type:'capture',id,url,messages,draft:currentDraft,draftTouched:touched};
  const json=JSON.stringify(p);
  if(json===last){dirty=false;return;}
  inFlight=true;
  try{
    const r=await send(p);
    if(archiveId!==id||location.href!==url)return;
    if(!r?.ok){notice('خطای ذخیره: '+(r?.error||'نامشخص'),'error');return;}
    if(!r.enabled){enabled=false;clearNotice();return;}
    if(r.saved||r.unchanged){
      last=json;previousIds=new Set(messages.map(m=>m.id));dirty=false;
      notice('ذخیره محلی تأیید شد · '+(r.count||0)+' پیام');
    }
  }catch{if(archiveId===id)notice('ذخیره جدید تأیید نشد','error');}
  finally{inFlight=false;}
}
function tick(){
  const changed=checkRoute();
  observedIds=domIds();
  if(changed||Date.now()-lastStatusAt>5000){lastStatusAt=Date.now();void status();}
  // Fixed sampling interval avoids endless debounce during streaming.
  if(enabled&&routeKey)void capture();
}
document.addEventListener('input',e=>{if(enabled&&editor()?.contains(e.target)){touched=true;dirty=true;clearTimeout(timer);timer=setTimeout(()=>{timer=null;void capture();},100);}},true);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')void capture(true);},true);
window.addEventListener('pagehide',()=>void capture(true),true);
chrome.runtime.onMessage.addListener(m=>{if(m?.type==='settings-changed')void status().then(()=>capture());});
const observer=new MutationObserver(()=>{if(!enabled||!routeKey||timer)return;timer=setTimeout(()=>{timer=null;void capture();},250);});
observer.observe(document.body||document.documentElement,{subtree:true,childList:true,characterData:true});
setInterval(tick,650);void status().then(()=>capture());
})();
