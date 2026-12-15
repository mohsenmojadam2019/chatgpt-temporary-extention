import {seal,open} from './core.js';
import {read,write} from './db.js';
// A user-pasted transcript is intentionally a separate record. It never
// replaces a captured chat, and works independently of worker revision.
export async function saveManual(title,text){
  if(typeof text!=='string'||!text.trim()||text.length>24000000)throw Error('متن مکالمه خالی یا بیش از حد طولانی است.');
  if(typeof title!=='string'||title.length>200)throw Error('عنوان نامعتبر است.');
  const settings=await read('meta','settings');
  if(!settings?.key||!settings.salt)throw Error('ابتدا صندوق را ایجاد کنید.');
  const id='d-'+crypto.randomUUID(),now=Date.now();
  const archive={id,title:title.trim()||'مکالمه دستی '+new Date(now).toLocaleString('fa-IR'),createdAt:now,updatedAt:now,source:'manual',messages:[{id:'manual-transcript',role:'user',text,versions:[]}],draft:'',drafts:[]};
  const record=await seal(archive,settings.key,settings.salt);
  await write('archives',record);
  const verified=await open(await read('archives',id),settings.key);
  if(verified.messages[0].text!==text)throw Error('تأیید ثبت ناموفق بود.');
  return {id,title:verified.title};
}
export async function listLocal(){
  const settings=await read('meta','settings');
  if(!settings?.key)return [];
  const records=await read('archives'),items=[];
  for(const record of records){
    try{const a=await open(record,settings.key);items.push({id:a.id,title:a.title,source:a.source||'auto',count:a.messages.length,updatedAt:a.updatedAt,draft:!!a.draft});}
    catch{items.push({id:record.id,title:'آرشیو نیازمند بررسی',count:record.count,updatedAt:record.updatedAt,damaged:true});}
  }
  return items.sort((a,b)=>b.updatedAt-a.updatedAt);
}
export async function readLocal(id){
  const settings=await read('meta','settings'),record=await read('archives',id);
  if(!settings?.key||!record)throw Error('آرشیو پیدا نشد.');
  return open(record,settings.key);
}
