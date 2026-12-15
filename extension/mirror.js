import {validId} from './core.js';
export function mirrorFileName(record){
  if(!validId(record?.id)||typeof record.salt!=='string'||!/^[A-Za-z0-9+/]{22}==$/.test(record.salt))throw Error('Invalid mirror record');
  const namespace=record.salt.replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
  return 'TCV-'+namespace+'-'+record.id+'.tcv.json';
}
export async function writeMirrorFile(record,folder){
  if(await folder.queryPermission({mode:'readwrite'})!=='granted')throw Error('مجوز پوشه پشتیبان لازم است.');
  const handle=await folder.getFileHandle(mirrorFileName(record),{create:true});
  const writer=await handle.createWritable();
  try{await writer.write(JSON.stringify(record));await writer.close();}
  catch(e){try{await writer.abort();}catch{}throw e;}
}
