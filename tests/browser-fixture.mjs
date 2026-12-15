import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {cp,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createServer} from 'node:http';
const base=resolve('.');
const work=await mkdtemp(join(base,'.qa-fixture-'));
const ext=join(work,'extension'),profile=join(work,'profile');
const a='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const server=createServer((req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1');
  const label=u.pathname.includes(a)?'alpha':u.pathname.includes(b)?'beta':'ordinary';
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  res.end('<!doctype html><html><head><title>Fixture '+label+'</title></head><body><main><article data-message-author-role="user" data-message-id="u-'+label+'">Question '+label+'</article><article data-message-author-role="assistant" data-message-id="a-'+label+'">Answer '+label+'</article><textarea id="prompt-textarea"></textarea></main></body></html>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const pattern='http://127.0.0.1/*';
await cp(join(base,'extension'),ext,{recursive:true});
for(const f of ['core.js','background.js','content.js','snapshot.js','manifest.json']){
 const p=join(ext,f);let s=await readFile(p,'utf8');
 // QA copy only. Never connect to the actual website or user's profile.
 s=s.replaceAll('https://chatgpt.com/*',pattern).replaceAll('https://chatgpt.com/',origin+'/').replaceAll('https://chatgpt.com',origin);
 await writeFile(p,s);
}
let context;
const logs=[];
try{
  context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,args:['--disable-extensions-except='+ext,'--load-extension='+ext],timeout:30000});
  context.on('page',p=>{p.on('pageerror',e=>logs.push('pageerror '+e.message));p.on('console',m=>{if(m.type()==='error')logs.push('console '+m.text());});});
  let sw=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:15000});
  sw.on('console',m=>{if(m.type()==='error')logs.push('worker '+m.text());});
  const extId=new URL(sw.url()).hostname;
  const p1=await context.newPage();await p1.goto(origin+'/c/'+a+'?temporary-chat=true');
  const p2=await context.newPage();await p2.goto(origin+'/c/'+b+'?temporary-chat=true');
  const normal=await context.newPage();await normal.goto(origin+'/c/cccccccc-cccc-cccc-cccc-cccccccccccc');
  const ui=await context.newPage();await ui.goto('chrome-extension://'+extId+'/vault.html');
  await ui.locator('#password').fill('4826');await ui.locator('#confirm').fill('4826');await ui.locator('#consent').check();await ui.locator('#create').click();
  await ui.locator('#controls').waitFor({state:'visible',timeout:15000});
  // Real browser tabs, service worker messaging, DOM, WebCrypto and disk IndexedDB.
  const scan=async()=>{await ui.locator('#scan').click();await ui.locator('#scan').waitFor({state:'visible'});await ui.waitForFunction(()=>!document.getElementById('scan').disabled,{timeout:15000});return ui.locator('#diagnostics').innerText();};
  let diag=await scan();
  console.log('SCAN',JSON.stringify(diag));
  console.log('STATS',await ui.locator('#stats').innerText());
  console.log('BANNER_A',await p1.locator('[data-tcv-notice="1"]').allTextContents());
  console.log('BANNER_B',await p2.locator('[data-tcv-notice="1"]').allTextContents());
  const state=await ui.evaluate(async()=>chrome.runtime.sendMessage({type:'list'}));
  console.log('ARCHIVE_COUNTS',JSON.stringify(state.archives?.map(x=>({count:x.count,title:x.title}))));
  assert.equal(state.archives?.length,2);
  assert.ok(state.archives.every(x=>x.count===2));
  assert.equal(await normal.locator('[data-tcv-notice="1"]').count(),0);
  // Add a message after setup to prove automatic updates (without scan).
  await p1.locator('main').evaluate(el=>{const n=document.createElement('article');n.setAttribute('data-message-author-role','user');n.setAttribute('data-message-id','new-alpha');n.textContent='Follow-up alpha';el.append(n);});
  await ui.waitForFunction(async()=>{const r=await chrome.runtime.sendMessage({type:'list'});return r.archives?.some(a=>a.count===3);},{},{timeout:12000});
  await context.close();context=null;
  context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,args:['--disable-extensions-except='+ext,'--load-extension='+ext],timeout:30000});
  sw=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:15000});
  const reopened=await context.newPage();await reopened.goto('chrome-extension://'+new URL(sw.url()).hostname+'/vault.html');
  await reopened.locator('#controls').waitFor({state:'visible',timeout:15000});
  const restored=await reopened.evaluate(async()=>chrome.runtime.sendMessage({type:'list'}));
  assert.equal(restored.archives?.length,2);assert.ok(restored.archives.some(x=>x.count===3));
  console.log('REAL_CHROMIUM_FIXTURE_PASS: opt-in, two tabs, normal exclusion, automatic update, close/reopen persistence');
}catch(e){
  console.log('REAL_CHROMIUM_FIXTURE_FAIL',e.message);
  console.log('ERRORS',JSON.stringify(logs));
  throw e;
}finally{await context?.close();await new Promise(r=>server.close(r));await rm(work,{recursive:true,force:true,maxRetries:5,retryDelay:500});}
