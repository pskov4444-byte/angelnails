import test from 'node:test';
import assert from 'node:assert/strict';
import {layout,validate} from '../../vk-layout.mjs';
import {createVkClient} from './vk.js';
test('address and amount',()=>{
 const m=layout('confirmation',{address:'Адрес'},{price:0});
 assert.match(m.text,/0 ₽/);assert.match(m.text,/Адрес/);assert.equal(m.keyboard,undefined);
 assert.ok(layout('reminder',{}, {date:'1 мая',time:'14:00'}).text.includes('Дедовичи, ул. Егорова, 14'));assert.doesNotMatch(layout('reminder').text,/💳/);
});
test('Only service templates',()=>{assert.throws(()=>layout('promo',{items:{promo:{text:'old'}}}));});
test('image without keyboard',async()=>{
 const vk=createVkClient({token:'test',fetchImpl:async(url,{body})=>{
 assert.equal(body.get('attachment'),'photo-1_2');
 assert.equal(body.has('keyboard'),false);
 return {json:async()=>({response:1})};
 }});
 const m=layout('confirmation',{items:{confirmation:{photo:'photo-1_2'}}});
 assert.ok((await vk.sendMessage(1,m.text,m)).ok);
 assert.throws(()=>validate('test',{text:'{цена}'}));
});
