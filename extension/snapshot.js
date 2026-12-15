// Self-contained function for an extension-owned isolated-world capture.
// The extension user explicitly enabled local archiving. Never send text off device.
export function snapshotVisible(expectedId){
  const u=new URL(location.href);
  if(u.origin!=='https://chatgpt.com'||u.searchParams.get('temporary-chat')!=='true')return {ok:false,reason:'مسیر موقت نیست.'};
  const match=u.pathname.match(/^\/c\/([a-z0-9-]{8,80})\/?$/i);
  if(!match||'c-'+match[1].toLowerCase()!==expectedId)return {ok:false,reason:'شناسه مکالمه تغییر کرده است.'};
  const selector='[data-message-author-role="user"],[data-message-author-role="assistant"]';
  const nodes=[...document.querySelectorAll(selector)];
  const main=document.querySelector('main')||document;
  for(const turn of main.querySelectorAll('[data-turn="user"],[data-turn="assistant"]')){
    if(!turn.matches(selector)&&!turn.querySelector(selector))nodes.push(turn);
  }
  nodes.sort((a,b)=>a===b?0:a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1);
  const seen=new Set(),messages=[];
  for(const [i,node] of nodes.entries()){
    if(node.getClientRects && node.getClientRects().length===0)continue;
    const role=node.getAttribute('data-message-author-role')||node.getAttribute('data-turn');
    if(!['user','assistant'].includes(role))continue;
    const id=node.getAttribute('data-message-id')||node.closest('[data-message-id]')?.getAttribute('data-message-id')||node.closest('[data-testid^="conversation-turn-"]')?.getAttribute('data-testid')||role+':'+i;
    if(seen.has(id))continue;
    const body=node.matches(selector)?node:node.querySelector('.markdown, .whitespace-pre-wrap, [data-message-content]')||node;
    const text=(body.innerText??body.textContent??'').trim();
    if(text){seen.add(id);messages.push({id,role,text});}
  }
  const editor=document.querySelector('#prompt-textarea')||document.querySelector('textarea[data-testid="prompt-textarea"]');
  const draft=editor?(editor.value??editor.innerText??editor.textContent??''):'';
  return {ok:true,id:expectedId,url:location.href,messages,draft,draftTouched:false};
}
