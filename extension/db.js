let opening;
export function database(){
  if(!opening) opening=new Promise((resolve,reject)=>{
    const req=indexedDB.open('temporary-chat-vault',1);
    req.onupgradeneeded=()=>{req.result.createObjectStore('meta');req.result.createObjectStore('archives',{keyPath:'id'});};
    req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{db.close();opening=null;};resolve(db);};
    req.onerror=()=>{opening=null;reject(req.error);};
  });
  return opening;
}
export async function read(store,key){
  const db=await database();return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,'readonly');const req=key===undefined?tx.objectStore(store).getAll():tx.objectStore(store).get(key);
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
}
export async function write(store,value,key){
  const db=await database();return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,'readwrite',{durability:'strict'});
    const obj=tx.objectStore(store); if(key===undefined)obj.put(value);else obj.put(value,key);
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Write aborted'));
  });
}
