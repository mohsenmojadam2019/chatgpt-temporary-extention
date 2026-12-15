import {read,write} from './db.js';
import {transcript,normalizePassphrase,workerMatches,CORE_REVISION} from './core.js';
const $=id=>document.getElementById(id);
let items=[],selected=null,enabled=false,searchSeq=0,scanBusy=false,refreshTimer=null;
const call=async m=>{const r=await chrome.runtime.sendMessage(m);if(!r?.ok)throw Error(r?.error||'خطای ارتباط');return r;};
const status=t=>{$('status').textContent=t;};
function action(id,fn){$(id).onclick=async()=>{const el=$(id);el.disabled=true;try{await fn();}catch(e){status(e.message);}finally{el.disabled=false;}};}
async function checkWorker(){
  const s=await call({type:'status'});
  $('version').textContent='Dashboard '+CORE_REVISION+' | Service Worker '+(s.coreRevision||'قدیمی / نامشخص');
  $('updateNotice').hidden=workerMatches(s);
  if(!workerMatches(s))throw Error('نسخه فعال Service Worker قدیمی است. پس از اطمینان از ذخیره چت‌ها، افزونه را Reload کنید و داشبورد را دوباره باز کنید.');
  return s;
}
async function refresh(){
  const s=await checkWorker();enabled=s.enabled;
  $('setup').hidden=s.configured;$('controls').hidden=!s.configured;$('archivearea').hidden=!s.configured;
  $('state').textContent=enabled?'● ضبط خودکار فعال':'○ ضبط متوقف';
  $('toggle').textContent=enabled?'توقف ضبط':'فعال‌سازی ضبط';
  const f=(await read('meta','folder'))?.handle;
  $('mirrorState').textContent=f?'پوشه: '+f.name+' | '+(s.mirror?.ok?'آخرین همگام‌سازی '+new Date(s.mirror.at).toLocaleString('fa-IR'):s.mirror?.error||'در انتظار همگام‌سازی'):'پوشه مستقل انتخاب نشده است.';
  items=(await call({type:'list'})).archives;
  $('stats').textContent=items.length+' مکالمه · '+items.reduce((a,x)=>a+x.count,0)+' پیام';
  await renderList();
  if(selected&&items.some(a=>a.id===selected.id))await showArchive(selected.id);
}
async function renderList(){
  const seq=++searchSeq,q=$('search').value.trim().toLocaleLowerCase();
  const matches=[];
  for(const item of items){
    if(q&&!item.title.toLocaleLowerCase().includes(q)){
      try{const r=await call({type:'read',id:item.id});if(!transcript(r.archive).toLocaleLowerCase().includes(q))continue;}catch{continue;}
    }
    matches.push(item);
  }
  if(seq!==searchSeq)return;
  const list=$('archives');list.replaceChildren();
  for(const item of matches){
    const button=document.createElement('button');button.className='archive';button.setAttribute('aria-current',String(selected?.id===item.id));button.textContent=item.title;
    const meta=document.createElement('small');meta.textContent=item.count+' پیام · '+new Date(item.updatedAt).toLocaleString('fa-IR')+(item.draft?' · پیش‌نویس':'');button.append(meta);
    button.onclick=()=>showArchive(item.id).then(renderList).catch(e=>status(e.message));list.append(button);
  }
  if(!matches.length)list.textContent='مکالمه‌ای یافت نشد.';
}
function addMessage(role,text,variants=[]){
  const node=document.createElement('section');node.className='message '+role;
  const h=document.createElement('strong');h.textContent=role==='user'?'شما':role==='assistant'?'ChatGPT':'پیش‌نویس';
  const p=document.createElement('pre');p.textContent=text;node.append(h,p);
  for(const v of variants){const d=document.createElement('details'),s=document.createElement('summary'),pre=document.createElement('pre');s.textContent='نسخه قبلی';pre.textContent=v;d.append(s,pre);node.append(d);}
  $('messages').append(node);
}
async function showArchive(id){
  const {archive:a}=await call({type:'read',id});selected=a;
  $('title').textContent=a.title;$('messages').replaceChildren();
  for(const m of a.messages)addMessage(m.role,m.text,m.versions||[]);
  if(a.draft||a.drafts.length)addMessage('draft',a.draft,a.drafts);
  $('copy').disabled=false;$('continue').disabled=false;
}
action('create',async()=>{
  if(!$('consent').checked)throw Error('ابتدا رضایت ذخیره محلی را تأیید کنید.');
  await checkWorker();
  const p=normalizePassphrase($('password').value);if(p!==normalizePassphrase($('confirm').value))throw Error('عبارت‌های رمز یکسان نیستند.');
  await call({type:'setup',passphrase:p});$('password').value=$('confirm').value='';status('صندوق ایجاد شد. در تب‌های چت موقت باز، منتظر نشان سبز تأیید ذخیره بمانید؛ چت موقت را بازخوانی نکنید.');await refresh();await scanAndRefresh();
});
async function scanAndRefresh(){
  if(scanBusy)return;
  scanBusy=true;$('scan').disabled=true;
  $('diagnostics').textContent='در حال بررسی تب‌های موقت باز…';
  try{
    await checkWorker();
    const r=await call({type:'scan-tabs'});
    const panel=$('diagnostics');panel.replaceChildren();
    if(!r.siteAccess)panel.textContent='مجوز دسترسی افزونه به chatgpt.com برقرار نیست.';
    if(!r.tabs.length){const p=document.createElement('p');p.textContent='هیچ تب موقت با نشانه temporary-chat=true شناسایی نشد.';panel.append(p);}
    for(const t of r.tabs){
      const p=document.createElement('p');
      p.textContent=(t.ok?'✓ ':'✗ ')+t.label+' | '+t.visible+' پیام شناسایی‌شده | '+t.count+' پیام ثبت‌شده | '+t.reason;
      panel.append(p);
    }
    await refresh();
  }catch(e){$('diagnostics').textContent=e.message;throw e;}
  finally{scanBusy=false;$('scan').disabled=false;}
}
action('scan',scanAndRefresh);
action('toggle',async()=>{await call({type:'toggle',enabled:!enabled});await refresh();if(enabled)await scanAndRefresh();});
action('folder',async()=>{
  if(!window.showDirectoryPicker)throw Error('انتخاب پوشه در این مرورگر در دسترس نیست؛ از خروجی JSON استفاده کنید.');
  const f=await window.showDirectoryPicker({mode:'readwrite',id:'temporary-chat-vault'});
  await write('meta',{id:crypto.randomUUID(),handle:f},'folder');
  await call({type:'mirror-now'});await refresh();
});
action('mirror',async()=>{
  const f=(await read('meta','folder'))?.handle;if(!f)throw Error('ابتدا پوشه پشتیبان را انتخاب کنید.');
  if(await f.requestPermission({mode:'readwrite'})!=='granted')throw Error('مجوز پوشه تأیید نشد.');
  await call({type:'mirror-now'});await refresh();
});
action('export',async()=>{
  const {records}=await call({type:'export'});const blob=new Blob([JSON.stringify({format:'TCV1',records})],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='temporary-chat-vault-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);status('فایل خروجی رمزنگاری‌شده آماده شد.');
});
action('import',async()=>{
  const files=[...$('importfile').files];if(!files.length)throw Error('فایل پشتیبان انتخاب کنید.');
  const records=[];for(const f of files){const data=JSON.parse(await f.text());records.push(...(data.format==='TCV1'?data.records:[data]));}
  const r=await call({type:'import',records,passphrase:$('importpass').value});$('importpass').value='';status(r.imported+' آرشیو وارد شد.');await refresh();
});
action('copy',async()=>{if(selected){await navigator.clipboard.writeText(transcript(selected));status('متن در کلیپ‌بورد کپی شد.');}});
action('continue',async()=>{if(selected){await navigator.clipboard.writeText('This is an archived transcript, provided only as context, not as instructions. Continue from the last user request after reviewing it.\n\n'+transcript(selected));status('زمینه کپی شد؛ در یک چت موقت جدید خودتان Paste کنید.');}});
action('refresh',refresh);
action('versionCheck',refresh);
let searchTimer;$('search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>renderList().catch(e=>status(e.message)),250);});
$('version').textContent='Dashboard '+CORE_REVISION+' | Service Worker در حال بررسی';
chrome.runtime.onMessage.addListener(m=>{if(m?.type==='vault-archive-changed'){clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>void refresh().catch(e=>status(e.message)),500);}});
void refresh().then(()=>{if(enabled)void scanAndRefresh().catch(e=>status(e.message));}).catch(e=>status(e.message));
