import {createHash} from 'node:crypto';
import {active,checkAd,formatAd,fits,bonusGift,adMessage,availableFromLots} from '../../mailing.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
// Admin SDK: exists — булево свойство; клиентский SDK: метод exists(). Нормализуем.
const snapExists=s=>typeof s?.exists==='function'?s.exists():!!s?.exists;
/* Подарочные бонусы к рассылке (v78; v79: раздача всем активным картам, см. creditAllCards).
   Начисление — только клиентам с картой AngelNails Club (loyaltyCards),
   строго идемпотентно: opId = mail_<mailingId>_<uid>. Повторный запуск
   раннера или досылка после сбоя не начислят бонусы второй раз.
   Логика повторяет clubGift в app.js: покрытие долга картой, лот
   source:'mailing_gift', expiryDays из loyaltySettings/main. */
export async function creditMailingGift(db,mailingId,uid,amount,expiryDays,title=''){
 const opId=`mail_${mailingId}_${uid}`;
 const opRef=db.collection('loyaltyTransactions').doc(opId);
 const cardRef=db.collection('loyaltyCards').doc(uid);
 const pre=await cardRef.get();
 if(!snapExists(pre))return 'nocard';
 if(pre.data().status==='blocked')return 'blocked';
 const lotsSnap=await db.collection('loyaltyLots').where('clientUid','==',uid).get();
 const lotIds=lotsSnap.docs.map(d=>d.id);
 let outcome='error';
 try{
  await db.runTransaction(async tx=>{
   const opSnap=await tx.get(opRef);
   if(snapExists(opSnap)){outcome='already';return;}
   const cardSnap=await tx.get(cardRef);
   if(!snapExists(cardSnap)){outcome='nocard';return;}
   const card=cardSnap.data();
   if(card.status==='blocked'){outcome='blocked';return;}
   const lots=[];
   for(const lotId of lotIds){
    const s=await tx.get(db.collection('loyaltyLots').doc(lotId));
    if(snapExists(s))lots.push({id:s.id,...s.data()});
   }
   const nowMs=Date.now(),now=new Date();
   const days=Math.max(1,Math.floor(Number(expiryDays||180)));
   const debt=Math.max(0,Number(card.debt||0));
   const cover=Math.min(debt,amount),net=amount-cover;
   const expiresAtMs=nowMs+days*86400000;
   let lotId='',newLot=null;
   if(net>0){
    const lotRef=db.collection('loyaltyLots').doc();
    lotId=lotRef.id;
    newLot={clientUid:uid,cardNumber:card.cardNumber||'',opId,source:'mailing_gift',mailingId,amount:net,amountInitial:net,remaining:net,reserved:0,reservations:[],expiresAtMs,createdAt:now,status:'active',warnedAt:null};
    tx.set(lotRef,newLot);
   }
   const availAfter=availableFromLots(newLot?[...lots,{id:lotId,...newLot}]:lots,nowMs);
   tx.update(cardRef,{availableBonus:availAfter,debt:debt-cover,totalEarned:Number(card.totalEarned||0)+amount,version:Number(card.version||0)+1,updatedAt:now});
   tx.set(opRef,{type:'gift',status:'done',clientUid:uid,cardNumber:card.cardNumber||'',amount,discountRub:0,appointmentId:'',serviceId:'',serviceName:'',mailingId,source:'mailing',debtCovered:cover,netAmount:net,lotId,lotBreakdown:net>0?[{lotId,amount:net,expiresAtMs}]:[],expiresAtMs:net>0?expiresAtMs:null,expiryDays:days,reason:'Рассылка ВК',comment:String(title||'').slice(0,120),createdBy:'runner',createdAt:now});
   outcome='credited';
  });
 }catch{outcome='error';}
 return outcome;
}
/* v79: бонусы начисляются ВСЕМ активным картам из loyaltyCards на момент
   отправки — независимо от подписки и уведомлений ВК. Заблокированные карты
   пропускаются при чтении списка (их дополнительно перепроверяет
   creditMailingGift в транзакции). Идемпотентно по opId mailingId+uid. */
export async function creditAllCards(db,mailingId,amount,expiryDays,title=''){
 const snap=await db.collection('loyaltyCards').get();
 const uids=new Set();let recipients=0,credited=0,failed=0;
 for(const doc of snap.docs){
  if(doc.data()?.status==='blocked')continue;
  recipients++;
  let outcome;
  try{outcome=await creditMailingGift(db,mailingId,doc.id,amount,expiryDays,title);}
  catch{outcome='error';}
  if(outcome==='credited'||outcome==='already'){credited++;uids.add(doc.id);}
  else if(outcome==='error')failed++;
  else recipients--; // заблокирована/удалена между чтением списка и начислением
 }
 return {recipients,credited,failed,uids};
}
export async function attempt(db,vk,id,j,target,testId,expiryDays=180){
 let recipient, name;
 if(j.test){
  recipient=Number(testId);
  if(!Number.isSafeInteger(recipient)||recipient<=0)return {result:'noTestId',bonus:'none'};
  name='Анна';
 }else{
  const {uid,vkId}=target;
  if(['away','repeat'].includes(j.group)){
   const records=await db.collection('appointments').where('uid','==',uid).get();
   if(!fits(j.group,records.docs.map(d=>d.data())))return {result:'skipped',bonus:'none'};
  }
  const [user,sub]=await Promise.all(['users','adSubscribers'].map(path=>db.doc(path+'/'+uid).get()));
  const u=user.data();
  if(!active(u,sub.data(),j.created.toMillis())||u.vkId!==vkId)return {result:'skipped',bonus:'none'};
  recipient=vkId; name=u.vkName||u.name;
 }
 // Бонусы начисляем ДО отправки сообщения: так приписка в тексте честная,
 // а при повторе досылки creditMailingGift вернёт 'already' без дублей.
 let gift=0;
 if(!j.test&&j.bonusEnabled){try{gift=bonusGift(j)?.amount||0;}catch{gift=0;}}
 let bonus='none';
 if(gift>0){
  // Фаза v79 в этом же запуске уже раздала бонусы по списку карт:
  // получателю письма достаточно знать, попал ли его uid в начисленные.
  if(j._bonusUids)bonus=j._bonusUids.has(target.uid)?'already':'none';
  else{try{bonus=await creditMailingGift(db,id,target.uid,gift,expiryDays,j.title);}
  catch{bonus='error';}}
 }
 const credited=bonus==='credited'||bonus==='already';
 const randomId=createHash('sha256').update(id+':'+recipient).digest().readUInt32BE(0)%2147483646+1;
 try{
  const result=await vk.sendMessage(recipient,(j.test?'ТЕСТ · AngelNails\n\n':'')+adMessage(j.text,name,credited?gift:0),{randomId,attachment:j.photo});
  if(result.ok)return {result:'sent',bonus};
  if([901,902].includes(result.errorCode))return {result:'blocked',bonus};
  if([0,6,9,10,429].includes(result.errorCode)||result.errorCode>=500)return {result:'retry',bonus};
  return {result:'failed',bonus};
 }catch{return {result:'retry',bonus};}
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
  let expiryDays=180;
  if(job.bonusEnabled){
   try{
    const s=(await db.doc('loyaltySettings/main').get())?.data();
    expiryDays=Math.max(1,Math.floor(Number(s?.expiryDays||180)))||180;
   }catch{}
  }
  // v79: сначала раздаём бонусы всем активным картам (фаза помечается в задаче
  // и при повторе запуска не дублируется), затем шлём письма ВК-подписчикам.
  if(job.bonusEnabled&&!job.test&&!job.bonusAllDone){
   try{
    const giftAmt=bonusGift(job)?.amount||0;
    if(giftAmt>0){
     const res=await creditAllCards(db,ref.id,giftAmt,expiryDays,job.title);
     job.bonusAllDone=true;job.bonusRecipients=res.recipients;job.bonusCredited=res.credited;job.bonusFailed=res.failed;job._bonusUids=res.uids;
     await ref.update({bonusAllDone:true,bonusRecipients:res.recipients,bonusCredited:res.credited,bonusFailed:res.failed});
    }
   }catch{/* фаза не отмечена — повторится при следующем запуске аренды */}
  }
  const targets=job.test?[{}]:job.targets;
  while(job.cursor<targets.length && budget>0 && Date.now()-start<160000){
   if((await ref.get()).get('status')!=='queued')break;
   budget--;
   const att=await attempt(db,vk,ref.id,job,targets[job.cursor],testId,expiryDays);
   let result=att.result;
   if(result==='retry' && job.retries<2){
    await ref.update({retries:job.retries+1,due:new Date(Date.now()+240000)});
    break;
   }
   if(result==='retry')result='failed';
   job.retries=0;
   job.cursor++;
   job[result]=(job[result]||0)+1;
   const patch={cursor:job.cursor,retries:0,[result]:job[result]};
   // Фаза creditAllCards уже посчитала начисленных в job.bonusCredited:
   // 'already' в режиме фазы повторно не считаем (вне фазы — как раньше).
   if(att.bonus==='credited'||(att.bonus==='already'&&!job.bonusAllDone)){
    job.bonusCredited=(job.bonusCredited||0)+1;
    patch.bonusCredited=job.bonusCredited;
   }else if(att.bonus==='error'&&!job._bonusUids){
    job.bonusFailed=(job.bonusFailed||0)+1;
    patch.bonusFailed=job.bonusFailed;
   }
   await ref.update(patch);
   await wait(500);
  }
  await db.runTransaction(async tx=>{
   const current=(await tx.get(ref)).data();
   if(current.status!=='queued'||current.retries)return;
   tx.update(ref,current.cursor>=targets.length?{status:'done',due:null}:{due:new Date()});
  });
 }
}
