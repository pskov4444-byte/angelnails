import {createHash} from 'node:crypto';
import {active,checkAd,formatAd,fits} from '../../mailing.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
export async function attempt(db,vk,id,j,target,testId){
 let recipient, name;
 if(j.test){
  recipient=Number(testId);
  if(!Number.isSafeInteger(recipient)||recipient<=0)return 'noTestId';
  name='Анна';
 }else{
  const {uid,vkId}=target;
  if(['away','repeat'].includes(j.group)){
   const records=await db.collection('appointments').where('uid','==',uid).get();
   if(!fits(j.group,records.docs.map(d=>d.data())))return 'skipped';
  }
  const [user,sub]=await Promise.all(['users','adSubscribers'].map(path=>db.doc(path+'/'+uid).get()));
  const u=user.data();
  if(!active(u,sub.data(),j.created.toMillis())||u.vkId!==vkId)return 'skipped';
  recipient=vkId; name=u.vkName||u.name;
 }
 const randomId=createHash('sha256').update(id+':'+recipient).digest().readUInt32BE(0)%2147483646+1;
 try{
  const result=await vk.sendMessage(recipient,(j.test?'ТЕСТ · AngelNails\n\n':'')+formatAd(j.text,name),{randomId,attachment:j.photo});
  if(result.ok)return 'sent';
  if([901,902].includes(result.errorCode))return 'blocked';
  if([0,6,9,10,429].includes(result.errorCode)||result.errorCode>=500)return 'retry';
  return 'failed';
 }catch{return 'retry';}
}
// Один активный запуск на кампанию. При сбое аренда истекает автоматически.
export async function runMail(db,vk,config,testId,wait=delay){
 if(config.dryRun)return;
 const start=Date.now();
 const list=await db.collection('adOutbox').where('due','<=',new Date()).orderBy('due').limit(4).get();
 let budget=60;
 for(const {ref} of list.docs){
  if(!budget||Date.now()-start>160000)break;
  const job=await db.runTransaction(async tx=>{
   const j=(await tx.get(ref)).data();
   if(!j||j.status!=='queued'||!j.due||j.due.toMillis()>Date.now())return null;
   tx.update(ref,{due:new Date(Date.now()+300000)});
   return j;
  });
  if(!job)continue;
  try{checkAd(job);}catch{await ref.update({status:'invalid',due:null});continue;}
  const targets=job.test?[{}]:job.targets;
  while(job.cursor<targets.length && budget>0 && Date.now()-start<160000){
   if((await ref.get()).get('status')!=='queued')break;
   budget--;
   let result=await attempt(db,vk,ref.id,job,targets[job.cursor],testId);
   if(result==='retry' && job.retries<2){
    await ref.update({retries:job.retries+1,due:new Date(Date.now()+240000)});
    break;
   }
   if(result==='retry')result='failed';
   job.retries=0;
   job.cursor++;
   job[result]=(job[result]||0)+1;
   await ref.update({cursor:job.cursor,retries:0,[result]:job[result]});
   await wait(500);
  }
  await db.runTransaction(async tx=>{
   const current=(await tx.get(ref)).data();
   if(current.status!=='queued'||current.retries)return;
   tx.update(ref,current.cursor>=targets.length?{status:'done',due:null}:{due:new Date()});
  });
 }
}
