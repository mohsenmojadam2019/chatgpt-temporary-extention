// Self-contained function for an extension-owned isolated-world capture.
// The extension user explicitly enabled local archiving. Never send text off device.
export function snapshotVisible(expectedId){
  const u=new URL(location.href);
  if(u.origin!=='https://chatgpt.com'||u.searchParams.get('temporary-chat')!=='true')return {ok:false,reason:'مسیر موقت نیست.'};
  const match=u.pathname.match(/^\/c\/([a-z0-9-]{8,80})\/?$/i);
  if(!match||'c-'+match[1].toLowerCase()!==expectedId)return {ok:false,reason:'شناسه مکالمه تغییر کرده است.'};
  function roleOf(node){
    const direct=node.getAttribute('data-message-author-role')||node.getAttribute('data-turn');
    if(direct==='user'||direct==='assistant')return direct;
    if(node.matches('[data-dil-response][data-dil-message-id]')||(node.matches('[data-dil-source-message-id][data-markdown-copy="contents"]')&&node.querySelector('[data-dil-response][data-dil-message-id]')))return 'assistant';
    const label=(node.getAttribute('aria-label')||node.querySelector('h5,h6,[role="heading"]')?.textContent||'').trim();
    if(/^(?:you said|you|شما گفتید|شما)[:：؟]?$/i.test(label))return 'user';
    if(/^(?:chatgpt said|chatgpt|دستیار|چت جی‌پی‌تی)[:：؟]?$/i.test(label))return 'assistant';
    return null;
  }
  const selector='[data-message-author-role="user"],[data-message-author-role="assistant"]';
  const nodes=[...document.querySelectorAll(selector)];
  const main=document.querySelector('main')||document;
  for(const turn of main.querySelectorAll('[data-turn="user"],[data-turn="assistant"]')){
    if(!turn.matches(selector)&&!turn.querySelector(selector))nodes.push(turn);
  }
  for(const turn of main.querySelectorAll('article[data-testid^="conversation-turn-"],article[data-turn-id]')){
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
  const seen=new Map(),messages=[];
  for(const [i,node] of nodes.entries()){
    if(node.getClientRects && node.getClientRects().length===0)continue;
    const role=roleOf(node);
    if(!['user','assistant'].includes(role))continue;
    const id=node.getAttribute('data-message-id')||node.closest('[data-message-id]')?.getAttribute('data-message-id')||node.getAttribute('data-dil-source-message-id')||node.getAttribute('data-dil-message-id')||node.closest('[data-testid^="conversation-turn-"]')?.getAttribute('data-testid')||role+':'+i;
    const body=node.matches(selector)||node.matches(responseSelector)?node:node.querySelector('.markdown, .whitespace-pre-wrap, [data-message-content]')||node;
    const text=(body.innerText??body.textContent??'').trim();
    if(text){const existing=seen.get(id);if(!existing){const message={id,role,text};seen.set(id,message);messages.push(message);}else if(existing.role===role&&node.matches(responseSelector)&&!existing.text.includes(text)){existing.text+='\n\n'+text;}}
  }
  const editor=document.querySelector('#prompt-textarea')||document.querySelector('textarea[data-testid="prompt-textarea"]');
  const draft=editor?(editor.value??editor.innerText??editor.textContent??''):'';
  return {ok:true,id:expectedId,url:location.href,messages,draft,draftTouched:false,diagnostics:'role='+document.querySelectorAll('[data-message-author-role]').length+' | turn='+document.querySelectorAll('[data-turn]').length+' | article='+document.querySelectorAll('article[data-testid^="conversation-turn-"],article[data-turn-id]').length+' | response='+document.querySelectorAll('[data-dil-source-message-id][data-markdown-copy="contents"],[data-dil-response][data-dil-message-id]').length};
}
