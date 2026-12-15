const $=id=>document.getElementById(id);
let enabled=false;
const call=async m=>{const r=await chrome.runtime.sendMessage(m);if(!r?.ok)throw Error(r?.error||'خطای ارتباط');return r;};
async function refresh(){try{const s=await call({type:'status'});enabled=s.enabled;$('status').textContent=!s.configured?'ابتدا صندوق را ایجاد کنید.':enabled?'● ضبط خودکار فعال است':'○ ضبط متوقف است';$('toggle').hidden=!s.configured;$('toggle').textContent=enabled?'توقف ضبط':'فعال‌کردن ضبط';}catch(e){$('status').textContent=e.message;}}
$('manage').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('vault.html')});
$('toggle').onclick=async()=>{try{await call({type:'toggle',enabled:!enabled});await refresh();}catch(e){$('status').textContent=e.message;}};
void refresh();