import test from 'node:test';
import assert from 'node:assert/strict';
import {active,audience,formatAd,checkAd} from '../../mailing.mjs';
import {attempt,runMail} from './mailing.js';
const stamp=t=>({toMillis:()=>t});
const c={at:stamp(2),vkId:22};
const u={role:'client',vkId:22,vkName:'Анна С.',vkMessagesAllowed:true};
const visit={status:'booked',date:'2020-01-01',time:'10:00'};
const rows=[[visit,visit],[visit],[visit,{...visit,date:'2099-12-01'}],[]].map((visits,i)=>({visits,uid:String(i),vkId:i+1}));
test('audiences and VK deduplication',()=>{
 assert.equal(audience([...rows,...rows],'all').length,4);
 assert.deepEqual(audience(rows,'picked',['2']),[rows[2]]);
 assert.deepEqual(audience(rows,'repeat'),[rows[0]]);
 assert.deepEqual(audience(rows,'away'),rows.slice(0,2));
});
test('opt-in is explicit and bound to the current account',()=>{
 assert.ok(active(u,c,3));
 for(const a of [null,{...c,vkId:44},{...c,at:stamp(5)}])assert.ok(!active(u,a,3));
 for(const m of [{vkMessagesAllowed:false},{vkNotificationsEnabled:false},{vkLinkedAt:stamp(3)}])assert.ok(!active({...u,...m},c));
});
test('format and validation',()=>{
 assert.match(formatAd('Привет, {имя}!','Анна С.'),/^Привет, Анна!/);
 assert.match(formatAd('Привет, {имя}!',''),/^Привет!/);
 assert.throws(()=>checkAd({title:'test',text:'https://example.org'}));
});
const job={group:'all',test:false,title:'Весна',text:'Привет, {имя}!',photo:'',created:stamp(3),targets:[{uid:'a',vkId:22}],status:'queued',cursor:0,retries:0,due:stamp(1)};
function mock(update={},result={ok:true}){
 const j={...job,...update},sent=[],docs={'users/a':u,'adSubscribers/a':c};
 const snapshot=()=>({data:()=>({...j}),get:k=>j[k]});
 const ref={id:'a',get:snapshot,update:patch=>{if(patch.due instanceof Date)patch.due=stamp(+patch.due);Object.assign(j,patch);}};
 const q={where:()=>q,orderBy:()=>q,limit:()=>q,get:()=>({docs:[{ref}]})};
 const db={doc:path=>({get:()=>({data:()=>docs[path]})}),collection:()=>q,runTransaction:fn=>fn({get:snapshot,update:(r,p)=>r.update(p)})};
 const vk={sendMessage:async(...args)=>{sent.push(args);return result;}};
 return {j,sent,docs,run:(id='',dryRun=false)=>runMail(db,vk,{dryRun},id,async()=>{})};
}
test('dry run, future and stopped jobs never send',async()=>{
 for(const patch of [{due:stamp(Date.now()+1e6)},{status:'cancelled'},{}]){
  const m=mock(patch);await m.run('',!Object.keys(patch).length);assert.equal(m.sent.length,0);
 }
});
test('completed job is not resent',async()=>{
 const m=mock();await m.run();await m.run();assert.equal(m.j.sent,1);assert.equal(m.sent.length,1);assert.equal(m.sent[0][0],22);
});
test('withdrawal after scheduling',async()=>{
 const m=mock();delete m.docs['adSubscribers/a'];await m.run();assert.equal(m.j.skipped,1);assert.equal(m.sent.length,0);
});
test('test cannot fall back to subscribers',async()=>{
 const m=mock({test:true});await m.run();assert.equal(m.sent.length,0);assert.equal(m.j.noTestId,1);
 const n=mock({test:true});await n.run('35');assert.equal(n.sent[0][0],35);assert.match(n.sent[0][1],/^ТЕСТ/);
});
test('901 and 902 are terminal',async()=>{
 for(const errorCode of [901,902]){const m=mock({},{ok:false,errorCode});await m.run();assert.equal(m.j.blocked,1);assert.equal(m.j.status,'done');}
});
test('temporary errors use the same VK random_id with a bounded retry count',async()=>{
 const m=mock({},{ok:false,errorCode:6});
 for(let i=0;i<3;i++){m.j.due=stamp(1);await m.run();}
 assert.equal(m.j.failed,1);assert.equal(m.sent.length,3);assert.equal(new Set(m.sent.map(a=>a[2].randomId)).size,1);
});
