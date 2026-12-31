import {photoOK} from './vk-layout.mjs';
export const groups={all:'Все подписчики',picked:'Выбрать вручную',repeat:'Постоянные · от двух визитов',away:'Без визитов 30 дней и без будущей записи'};
export function active(user,c,cutoff=Infinity){
 return user?.role==='client' && user.vkMessagesAllowed===true && user.vkNotificationsEnabled!==false &&
 Number.isSafeInteger(user.vkId) && user.vkId>0 && user.vkId===c?.vkId &&
 c.at?.toMillis()<=cutoff && (!user.vkLinkedAt || user.vkLinkedAt.toMillis()<=c.at.toMillis());
}
export function fits(group,visits,now=Date.now()){
 if(['all','picked'].includes(group))return true;
 const times=visits.filter(a=>a.status==='booked').map(a=>Date.parse(a.date+'T'+a.time+':00+03:00')).filter(Number.isFinite);
 const past=times.filter(t=>t<=now);
 return group==='repeat'?past.length>=2:group==='away'&&past.length>0&&times.every(t=>t<=now-30*86400000);
}
export function audience(rows,group,selected=[]){
 const seen=new Set(),chosen=new Set(selected);
 return rows.filter(r=>{
  if(seen.has(r.vkId)|| (group==='picked'&&!chosen.has(r.uid))||!fits(group,r.visits))return false;
  seen.add(r.vkId);return true;
 });
}
export function formatAd(text,name){
 const first=String(name||'').trim().split(/\s+/)[0].slice(0,50);
 return text.trim().replace(/,? *\{имя\}/g,m=>first?m.replace('{имя}',()=>first):'')+
 '\n\nЧтобы отписаться, откройте профиль AngelNails и отключите «Акции в ВК».';
}
export function checkAd(a){
 if(!a.title.trim()||!a.text.trim())throw Error('Введите название и текст.');
 if(a.title.length>90||a.text.length>2200||formatAd(a.text,'И'.repeat(50)).length>3900)throw Error('Сократите текст или название.');
 if(!photoOK(a.photo))throw Error('Проверьте ID фото ВК.');
 if(/https?:\/\/|www\./i.test(a.text)) throw Error('Уберите ссылку из текста.');
 if(/[{}]/.test(a.text.replaceAll('{имя}','')))throw Error('Для подстановки используйте {имя}.');
 const gift=bonusGift(a);
 if(gift&&adMessage(a.text,'И'.repeat(50),gift.amount).length>3900)throw Error('Сократите текст — с припиской о бонусах он слишком длинный.');
}

/* --- Подарочные бонусы к рассылке (v78) --- */
export function bonusGift(a){
 if(!a?.bonusEnabled)return null;
 const amount=Math.floor(Number(a.bonusAmount||0));
 if(!Number.isSafeInteger(amount)||amount<1||amount>1000)throw Error('Укажите количество бонусов: целое число от 1 до 1000.');
 return {amount};
}
export function giftLine(amount){
 return `\n\n🎁 Вам начислено +${amount} бонусов AngelNails Club! Баланс можно посмотреть в приложении.`;
}
export function adMessage(text,name,bonusAmount=0){
 const base=formatAd(text,name);
 if(!bonusAmount)return base;
 const cut='\n\nЧтобы отписаться';
 return base.includes(cut)?base.replace(cut,giftLine(bonusAmount)+cut):base+giftLine(bonusAmount);
}
export function lotActiveSrv(lot,nowMs){
 return !!lot&&lot.status!=='burned'&&lot.status!=='exhausted'&&!(Number(lot.expiresAtMs||0)>0&&Number(lot.expiresAtMs)<=nowMs);
}
export function availableFromLots(lots,nowMs){
 return (lots||[]).filter(l=>lotActiveSrv(l,nowMs))
  .reduce((sum,l)=>sum+Math.max(0,Number(l.remaining||0)-Number(l.reserved||0)),0);
}
