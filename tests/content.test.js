import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../extension/content.js',import.meta.url),'utf8');
const TEMP='https://chatgpt.com/c/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa?temporary-chat=true';
const NORMAL='https://chatgpt.com/c/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
function fixtureNode(role,id,text,order,turn=false){
  return {
    innerText:text,textContent:text,
    getAttribute(name){return name==='data-message-id'?id:name===(turn?'data-turn':'data-message-author-role')?role:null;},
    matches(selector){return !turn&&selector==='[data-message-author-role]';},
    closest(){return null;},querySelector(){return null;},
    compareDocumentPosition(other){return order<other.order?4:2;},order
  };
}
test('content script sends visible messages, supports fallback turn DOM, and stops on normal chat',async()=>{
  let location=new URL(TEMP),enabled=false,listener=null,interval=null;
  const user=fixtureNode('user','user-one','fixture question',1);
  const assistant=fixtureNode('assistant','assistant-one','fixture answer',2,true);
  const root={querySelectorAll(selector){return selector.startsWith('[data-message-author-role')?[user]:selector.startsWith('[data-turn')?[assistant]:[];}};
  const calls=[],notices=[];
  const doc={
    querySelector(selector){return selector==='main'?root:null;},querySelectorAll(sel){return sel.startsWith('[data-message-author-role')?[user]:[];},
    body:{append(n){notices.push(n);}},createElement(){return {style:{},textContent:'',setAttribute(){},remove(){}};},
    addEventListener(){},removeEventListener(){},visibilityState:'visible'
  };
  const ctx=vm.createContext({
    URL,Node:{DOCUMENT_POSITION_FOLLOWING:4},Date,crypto:globalThis.crypto,
    get location(){return location;},document:doc,
    window:{addEventListener(){},removeEventListener(){}},
    MutationObserver:class{observe(){}disconnect(){}},
    setInterval(fn){interval=fn;return 1;},clearInterval(){},
    setTimeout(){return 1;},clearTimeout(){},
    chrome:{runtime:{sendMessage:async m=>{
      calls.push(m);if(m.type==='status')return {ok:true,enabled};
      if(m.type==='capture')return {ok:true,enabled:true,saved:true,count:m.messages.length};
      throw Error('unexpected message');
    },onMessage:{addListener(fn){listener=fn;},removeListener(){}}}}
  });
  vm.runInContext(source,ctx);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.filter(m=>m.type==='capture').length,0);
  assert.ok(listener);
  const invoke=m=>new Promise(resolve=>listener(m,{},resolve));
  assert.equal((await invoke({type:'vault-probe'})).revision,'1.0.6');
  enabled=true;
  const r=await invoke({type:'vault-capture-now'});
  assert.equal(r.ok,true);assert.equal(r.visible,2);assert.equal(r.count,2);
  const capture=calls.find(m=>m.type==='capture');
  assert.equal(capture.id,'c-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  assert.deepEqual(JSON.parse(JSON.stringify(capture.messages)),[
    {id:'user-one',role:'user',text:'fixture question'},
    {id:'assistant-one',role:'assistant',text:'fixture answer'}
  ]);
  assert.match(notices.at(-1).textContent,/۲|2/);
  const before=calls.filter(m=>m.type==='capture').length;
  location=new URL(NORMAL);interval();
  const stopped=await invoke({type:'vault-capture-now'});
  assert.equal(stopped.ok,false);
  assert.equal(calls.filter(m=>m.type==='capture').length,before);
  ctx.__temporaryChatVaultInstance.dispose();
});

import {snapshotVisible} from '../extension/snapshot.js';
test('direct snapshot recognizes explicit visible message roles and rejects normal or changed routes',()=>{
 const user=fixtureNode('user','u','Synthetic user',1),assistant=fixtureNode('assistant','a','Synthetic assistant',2);
 const source='('+snapshotVisible.toString()+')';
 const ctx=vm.createContext({URL,Node:{DOCUMENT_POSITION_FOLLOWING:4},location:new URL(TEMP),document:{querySelectorAll:s=>s.startsWith('[data-message-author-role')?[user,assistant]:[],querySelector:()=>null}});
 const snap=vm.runInContext(source,ctx);
 const id='c-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 assert.equal(snap(id).messages.length,2);
 assert.equal(snap('c-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb').ok,false);
 ctx.location=new URL(NORMAL);assert.equal(snap(id).ok,false);
});

test('direct snapshot recognizes explicit heading roles inside conversation turn articles',()=>{
 const make=(label,id,text,order)=>({
   innerText:text,textContent:text,order,
   getAttribute(k){return k==='data-message-id'?id:null;},
   matches(){return false;},contains(){return false;},closest(){return null;},
   querySelector(sel){return sel==='h5,h6,[role="heading"]'?{textContent:label}:null;},
   compareDocumentPosition(other){return order<other.order?4:2;}
 });
 const nodes=[make('You said:','u-heading','Fixture question',1),make('ChatGPT said:','a-heading','Fixture response',2),make('Unrelated','ignore','Not a message',3)];
 const doc={querySelectorAll:s=>s.startsWith('article')?nodes:[],querySelector:()=>null};
 const ctx=vm.createContext({URL,Node:{DOCUMENT_POSITION_FOLLOWING:4},location:new URL(TEMP),document:doc});
 const result=vm.runInContext('('+snapshotVisible.toString()+')',ctx)('c-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
 assert.equal(result.messages.length,2);
 assert.deepEqual(JSON.parse(JSON.stringify(result.messages.map(x=>x.role))),['user','assistant']);
});

test('current response wrapper from supplied Elements screenshot is captured without duplicate inner nodes',()=>{
 const outerAttr={'data-dil-source-message-id':'fixture-stable-id','data-markdown-copy':'contents'};
 const innerAttr={'data-dil-response':'','data-dil-message-id':'fixture-stable-id'};
 function node(attrs,text,order){
  return {innerText:text,textContent:text,order,attrs,children:[],
   getAttribute(k){return this.attrs[k]??null;},
   matches(selector){return selector.split(',').some(group=>{
     const attrs=[...group.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)];
     return attrs.length>0&&attrs.every(([,k,v])=>this.attrs[k]!==undefined&&(v===undefined||this.attrs[k]===v));
   });},
   closest(sel){return this.matches(sel)?this:this.parent?.closest(sel)||null;},
   contains(n){return this===n||this.children.some(c=>c.contains(n));},
   querySelector(sel){return this.children.find(c=>c.matches(sel))||null;},
   getClientRects(){return [1];},
   compareDocumentPosition(other){return order<other.order?4:2;}
  };
 }
 const outer=node(outerAttr,'Fixture response part one',1);
 const inner=node(innerAttr,'Fixture response part one',2);
 outer.children=[inner];inner.parent=outer;
 const second=node(outerAttr,'Fixture response part two',3);
 const secondInner=node(innerAttr,'Fixture response part two',4);
 second.children=[secondInner];secondInner.parent=second;
 const unrelated=node({'data-dil-source-message-id':'unclassified','data-markdown-copy':'contents'},'Not a confirmed response',5);
 const hidden=node({'data-dil-response':'','data-dil-message-id':'hidden-fixture'},'Hidden text',6);hidden.getClientRects=()=>[];
 const nodes=[outer,inner,second,secondInner,unrelated,hidden];
 const doc={querySelectorAll:s=>nodes.filter(n=>n.matches(s)),querySelector:()=>null};
 const ctx=vm.createContext({URL,Node:{DOCUMENT_POSITION_FOLLOWING:4},location:new URL(TEMP),document:doc});
 const result=vm.runInContext('('+snapshotVisible.toString()+')',ctx)('c-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
 assert.equal(result.messages.length,1);
 assert.equal(result.messages[0].id,'fixture-stable-id');
 assert.equal(result.messages[0].role,'assistant');
 assert.equal(result.messages[0].text,'Fixture response part one\n\nFixture response part two');
});
