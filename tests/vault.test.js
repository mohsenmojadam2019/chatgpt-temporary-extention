import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,rename} from 'node:fs/promises';
import {join} from 'node:path';
import 'fake-indexeddb/auto';
import {CORE_REVISION,workerMatches,normalizePassphrase,route,captureRoute,merge,derive,randomSalt,seal,open,validateCapture,transcript} from '../extension/core.js';
import {mirrorFileName,writeMirrorFile} from '../extension/mirror.js';
const A='c-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='c-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const url=id=>'https://chatgpt.com/c/'+id.slice(2)+'?temporary-chat=true';
const msg=(id,role,text)=>({id,role,text});
const payload=(id,messages=[],draft='',draftTouched=false)=>({id,messages,draft,draftTouched,url:url(id)});
const pass='synthetic-test-passphrase-only';
test('exact temporary URL scope; normal, foreign, and unsupported routes rejected',()=>{
  assert.equal(route(url(A)),A);
  assert.equal(route('https://chatgpt.com/?temporary-chat=true'),'draft');
  for(const u of ['https://chatgpt.com/c/aaaaaaaa','https://chatgpt.com/c/aaaaaaaa?temporary-chat=false','https://example.com/?temporary-chat=true','https://chatgpt.com.evil.example/?temporary-chat=true','https://chatgpt.com/settings?temporary-chat=true'])assert.equal(route(u),null,u);
});
test('partial DOM, empty page, shorter stream and edited response cannot erase previous text',()=>{
  let a=merge(null,payload(A,[msg('u1','user','question'),msg('a1','assistant','long answer')]),1);
  assert.equal(merge(a,payload(A,[]),2),null);
  assert.equal(merge(a,payload(A,[msg('a1','assistant','long')]),3),null);
  a=merge(a,payload(A,[msg('a1','assistant','different answer'),msg('u2','user','new question')]),4);
  assert.equal(a.messages.length,3);assert.equal(a.messages[1].versions[0],'long answer');
  assert.match(transcript(a),/long answer/);assert.match(transcript(a),/different answer/);
});
test('unsent draft retained, edits preserved, new message clears only current draft',()=>{
  let a=merge(null,payload(A,[],'first draft',true),1);
  assert.equal(merge(a,payload(A),2),null);
  a=merge(a,payload(A,[],'edited draft',true),3);assert.deepEqual(a.drafts,['first draft']);
  a=merge(a,payload(A,[msg('u1','user','edited draft')],'',true),4);
  assert.equal(a.draft,'');assert.deepEqual(a.drafts,['first draft','edited draft']);
});
test('payload bounds and invalid roles rejected instead of silently truncating',()=>{
  assert.throws(()=>validateCapture(payload(A,[msg('x','system','hidden')])));
  assert.throws(()=>validateCapture(payload(A,[],'x'.repeat(2000001),true)));
  assert.equal(validateCapture(payload(A,[msg('x','user','x'.repeat(50000))])).messages[0].text.length,50000);
});
test('AES-GCM, non-extractable key, wrong password, changed archive ID and tamper',async()=>{
  const salt=randomSalt(),key=await derive(pass,salt),bad=await derive('wrong-password-test',salt);
  assert.equal(key.extractable,false);
  const a=merge(null,payload(A,[msg('u','user','synthetic-private-text')]),1);
  const r=await seal(a,key,salt),r2=await seal(a,key,salt);
  assert.notEqual(r.iv,r2.iv);assert.ok(!JSON.stringify(r).includes('synthetic-private-text'));
  assert.deepEqual(await open(r,key),a);
  await assert.rejects(open(r,bad));await assert.rejects(open({...r,id:B},key));
  await assert.rejects(open({...r,ciphertext:(r.ciphertext[0]==='A'?'B':'A')+r.ciphertext.slice(1)},key));
});
test('1000 independent disk file reopen/decryption cycles, two distinct archives',async()=>{
  const directory=await mkdtemp(join(process.cwd(),'.synthetic-vault-test-'));
  try{
    const salt=randomSalt(),key=await derive(pass,salt);
    const records=await Promise.all([A,B].map((id,i)=>seal(merge(null,payload(id,[msg('u','user','fixture '+i)]),i+1),key,salt)));
    const file=join(directory,'backup.json'),temp=join(directory,'backup.tmp');
    await writeFile(temp,JSON.stringify({records}));await rename(temp,file);
    const reopenedKey=await derive(pass,salt);
    for(let i=0;i<1000;i++){
      const bundle=JSON.parse(await readFile(file,'utf8'));
      const r=bundle.records[i%2];
      assert.equal((await open(r,reopenedKey)).messages[0].text,'fixture '+(i%2));
    }
  }finally{await rm(directory,{recursive:true,force:true});}
});
test('service worker integration: opt-in, separate chats, strict route, concurrent writes, reopen DB and restore',async()=>{
  let listener;let mode='normal',access=true;const injected=[],direct=[],probed=new Set();
  const event=()=>({addListener(){}});
  globalThis.chrome={runtime:{sendMessage:async()=>{},getURL:p=>'chrome-extension://fixture/'+p,onMessage:{addListener(fn){listener=fn;}},onStartup:event(),onInstalled:event()},tabs:{query:async()=>[{id:11,url:url(A),title:'fixture A'},{id:12,url:'https://chatgpt.com/c/normalchat'},{id:13,url:url(B),title:'fixture B'}],get:async id=>({url:id===11?url(A):id===13?url(B):'https://chatgpt.com/c/normalchat'}),sendMessage:async (id,m)=>{if(!probed.has(id))return undefined;if(m.type==='vault-probe')return {revision:CORE_REVISION};if(m.type==='vault-capture-now'){if(mode==='fallback')throw Error('message port closed');return {revision:CORE_REVISION,ok:true,visible:1,count:1,reason:'fixture'};}return {revision:CORE_REVISION};}},scripting:{executeScript:async x=>{if(x.func){const id=x.target.tabId===11?A:B;direct.push(x.target.tabId);if(id===B)throw Error('fixture injection denied');return [{frameId:0,result:{ok:true,...payload(id,[msg('u','user','chat A'),msg('a','assistant','response A')])}}];}injected.push(x.target.tabId);probed.add(x.target.tabId);}},permissions:{contains:async()=>access},alarms:{get:async()=>({}),create:async()=>{},onAlarm:event()}};
  await import('../extension/background.js');
  const ui={url:'chrome-extension://fixture/vault.html'};
  const sender=id=>({frameId:0,url:url(id),tab:{id:id===A?11:13,url:url(id)}});
  const send=(m,s=ui)=>new Promise(resolve=>{assert.equal(listener(m,s,resolve),true);});
  const capture=(id,messages,s=sender(id))=>send({type:'capture',...payload(id,messages)},s);
  assert.equal((await capture(A,[msg('u','user','before consent')])).enabled,false);
  assert.equal((await send({type:'list'})).archives.length,0);
  assert.equal((await send({type:'status'})).coreRevision,CORE_REVISION);
  assert.equal((await send({type:'setup',passphrase:'4826'})).ok,true);
  assert.deepEqual(injected.sort((a,b)=>a-b),[11,13]);
  const scan=await send({type:'scan-tabs'});assert.equal(scan.ok,true);assert.equal(scan.siteAccess,true);assert.equal(scan.tabs.length,2);assert.ok(scan.tabs.every(t=>t.ok&&t.count===1));assert.equal(injected.length,2);
  assert.equal((await send({type:'scan-tabs'},sender(A))).ok,false);
  const spaSender={...sender(A),url:'https://chatgpt.com/'};
  assert.equal((await send({type:'status',url:url(A)},spaSender)).enabled,true);
  const regular={frameId:0,url:'https://chatgpt.com/c/aaaaaaaa',tab:{id:1,url:'https://chatgpt.com/c/aaaaaaaa'}};
  assert.equal((await capture(A,[msg('u','user','normal chat')],regular)).ok,false);
  assert.equal((await capture(B,[msg('u','user','spoof')],sender(A))).ok,false);
  assert.equal((await send({type:'list'},sender(A))).ok,false);
  const results=await Promise.all([
    capture(A,[msg('u','user','chat A')],spaSender),capture(B,[msg('u','user','chat B')]),
    capture(A,[msg('u','user','chat A'),msg('a','assistant','response A')])
  ]);
  assert.ok(results.every(r=>r.ok&&r.saved));
  assert.equal((await send({type:'list'})).archives.length,2);
  assert.equal((await send({type:'read',id:A})).archive.messages.length,2);
  assert.equal((await send({type:'read',id:B})).archive.messages[0].text,'chat B');
  mode='fallback';const repaired=await send({type:'scan-tabs'});assert.equal(repaired.ok,true);assert.equal(repaired.tabs[0].ok,true);assert.equal(repaired.tabs[0].count,2);assert.equal(repaired.tabs[1].ok,false);assert.deepEqual(direct.sort((a,b)=>a-b),[11,13]);
  access=false;const denied=await send({type:'scan-tabs'});assert.equal(denied.siteAccess,false);assert.ok(denied.tabs.every(t=>!t.ok));assert.equal(direct.length,2);access=true;mode='normal';
  const {database,read}=await import('../extension/db.js?fresh-connection');
  const db=await database();const settings=await read('meta','settings');assert.equal(settings.enabled,true);
  assert.equal((await open(await read('archives',A),settings.key)).messages[1].text,'response A');db.close();
  assert.equal((await send({type:'toggle',enabled:false})).enabled,false);
  assert.equal((await capture(A,[msg('x','user','after stop')])).enabled,false);
  const exported=await send({type:'export'});assert.equal(exported.records.length,2);
  assert.equal((await send({type:'import',records:exported.records,passphrase:'invalid-password-123'})).ok,false);
  assert.equal((await send({type:'import',records:exported.records,passphrase:'۴۸۲۶'})).imported,0);
  assert.equal((await send({type:'list'})).archives.length,2);
});

test('disk mirror writes distinct vault namespaces, denied permissions and failed writes retain prior file',async()=>{
  const directory=await mkdtemp(join(process.cwd(),'.synthetic-mirror-test-'));
  let granted=true,fail=false;
  const folder={
    queryPermission:async()=>granted?'granted':'denied',
    getFileHandle:async name=>({createWritable:async()=>{
      const dest=join(directory,name),temp=dest+'.tmp';
      return {write:async data=>{await writeFile(temp,data);if(fail)throw Error('simulated disk full');},close:async()=>rename(temp,dest),abort:async()=>rm(temp,{force:true})};
    }})
  };
  try{
    const salt=randomSalt(),key=await derive(pass,salt);
    const record=await seal(merge(null,payload(A,[msg('u','user','original')]),1),key,salt);
    await writeMirrorFile(record,folder);
    const file=join(directory,mirrorFileName(record)),original=await readFile(file,'utf8');
    assert.equal(JSON.parse(original).id,A);
    assert.notEqual(mirrorFileName({...record,salt:randomSalt()}),mirrorFileName(record));
    const updated=await seal(merge(null,payload(A,[msg('u','user','updated')]),2),key,salt);
    granted=false;await assert.rejects(writeMirrorFile(updated,folder));
    granted=true;fail=true;await assert.rejects(writeMirrorFile(updated,folder));
    assert.equal(await readFile(file,'utf8'),original);
    fail=false;await writeMirrorFile(updated,folder);
    assert.equal((await open(JSON.parse(await readFile(file,'utf8')),key)).messages[0].text,'updated');
  }finally{await rm(directory,{recursive:true,force:true});}
});

 test('four-digit PIN derives a recoverable key; legacy passphrases remain supported',async()=>{
  const salt=randomSalt();
  const pin='4826';
  const key=await derive(pin,salt);
  const a=merge(null,payload(A,[msg('u','user','PIN fixture')]),1);
  const r=await seal(a,key,salt);
  assert.deepEqual(await open(r,await derive(pin,salt)),a);
  assert.deepEqual(await open(r,await derive('۴۸۲۶',salt)),a);
  assert.deepEqual(await open(r,await derive('٤٨٢٦',salt)),a);
  await assert.rejects(open(r,await derive('4827',salt)));
  for(const invalid of ['123','12345','abcd','12a4','shortpass','4826\n'])await assert.rejects(derive(invalid,salt));
  assert.equal((await derive(pass,salt)).extractable,false);
});

 test('dashboard detects legacy or mismatched worker before setup',()=>{
  assert.equal(workerMatches({configured:false}),false);
  assert.equal(workerMatches({coreRevision:'1.0.1'}),false);
  assert.equal(workerMatches({coreRevision:CORE_REVISION}),true);
  assert.equal(normalizePassphrase('۱۲۳۴'),'1234');
  assert.equal(normalizePassphrase('١٢٣٤'),'1234');
  assert.equal(normalizePassphrase('۱۲۳۴-long-legacy'),'۱۲۳۴-long-legacy');
});

 test('SPA capture validates live temporary tab identity, not stale document route',()=>{
 const s={frameId:0,tab:{id:11,url:'https://chatgpt.com/'},url:'https://chatgpt.com/'};
 assert.equal(captureRoute(s,url(A),url(A)),A);
 assert.equal(captureRoute(s,url(A),url(B)),null);
 assert.equal(captureRoute(s,'https://chatgpt.com/c/aaaaaaaa',url(A)),null);
 assert.equal(captureRoute({...s,frameId:1},url(A),url(A)),null);
 assert.equal(captureRoute({...s,url:'https://example.com/'},url(A),url(A)),null);
 assert.equal(captureRoute({...s,documentLifecycle:'cached'},url(A),url(A)),null);
});
