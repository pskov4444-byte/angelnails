export const studioAddress='Дедовичи, ул. Егорова, 14';
export const titles = {test:'Подключение',confirmation:'Подтверждение',reminder:'Напоминание',move:'Перенос',cancellation:'Отмена',review:'Отзыв'};
const visit = '💅 {услуга}\n📅 {дата} в {время}\n💳 {цена}\n📍 {адрес}';
export const defaults = {
 test:'{приветствие} 🌸\n\nВы подключили уведомления AngelNails ВКонтакте. За час до визита мы напомним о записи.\n\nУправлять уведомлениями можно в профиле.',
 confirmation:'{приветствие} 💗\nВы записаны в AngelNails!\n\n'+visit+'\n\nЗа час до визита пришлём напоминание. До встречи!',
 reminder:'{приветствие} ⏰\nПримерно через час ждём вас в AngelNails!\n\n'+visit+'\n\nЕсли задерживаетесь, напишите нам в ответ.',
 move:'{приветствие} 🌷\nВаша запись в AngelNails перенесена.\n\n'+visit+'\n\nЕсли новое время не подходит, напишите нам.',
 cancellation:'{приветствие} 🕊️\nВаша запись в AngelNails отменена.\n\n💅 {услуга}\n📅 {дата} в {время}\n\nВы можете выбрать другое время на сайте.',
 review:'{приветствие} 💖\nСпасибо за визит в AngelNails!\n\n💅 {услуга} · {дата}\n\nПоделитесь впечатлением о работе мастера. Ваш отзыв поможет другим клиентам выбрать услугу.',
};
export const photoOK = value => !value || /^photo-?\d+_\d+(_[a-zA-Z0-9_-]+)?$/.test(value);
export const cleanText = text=>String(text||'').replace(/\{сайт\}|(?:https?:\/\/|www\.)\S+/gi,'').trim();
export function layout(kind, settings={}, data={}) {
 if(!Object.hasOwn(titles,kind)) throw Error('Неизвестный шаблон');
 settings={...settings,address:settings.address?.trim()||studioAddress};
 const item=settings.items?.[kind]||{};
 const vars={'приветствие':data.name?'Здравствуйте, '+data.name+'!':'Здравствуйте!', 'услуга':data.service||'Ваша процедура','дата':data.date,'время':data.time,'цена':Number.isFinite(data.price)?data.price.toLocaleString('ru-RU')+' ₽':'','адрес':settings.address?.trim()};
 const text=(cleanText(item.text)||defaults[kind]).split('\n')
 .filter(line=>!Object.keys(vars).some(k=>!vars[k]&&line.includes('{'+k+'}')))
 .map(line=>line.replace(/\{([^{}]+)\}/g,(m,k)=>vars[k]??m)).join('\n').replace(/\n{3,}/g,'\n\n').trim();
 return {text,attachment:item.photo||''};
}
export function validate(kind,item){
 if(!item.text.trim()||item.text.length>2200) throw Error('Введите текст до 2200 символов.');
 if(!photoOK(item.photo)) throw Error('Нужен ID фотографии ВК, например photo-123_456.');
 const keys=['приветствие','адрес'];
 if(kind!=='test') keys.push('услуга','дата','время','цена');
 for(const m of item.text.matchAll(/\{([^{}]+)\}/g)) if(!keys.includes(m[1])) throw Error('Недоступная переменная '+m[0]);
 if(!layout(kind,{items:{[kind]:item}},{service:'Услуга',date:'1 мая',time:'12:00',price:1}).text.trim()) throw Error('Добавьте текст без адреса.');
}
/* AngelNails Club (v61): шаблоны бонусных уведомлений.
   Тексты по умолчанию дублируют значения из приложения (loyaltySettings/main);
   сохранённые мастером шаблоны в Firestore имеют приоритет. */
export const loyaltyDefaults = {
 accrual:'🌸 Здравствуйте, {name}! За визит {visit} начислено +{amount} бонусов AngelNails Club. Баланс: {balance} Б. Бонусы сгорят {expiryDate} — успейте воспользоваться!',
 spend:'💗 Здравствуйте, {name}! По записи {visit} списано {amount} бонусов (скидка {discount} ₽). Остаток: {balance} Б.',
 expiry:'⏰ Здравствуйте, {name}! {amount} бонусов AngelNails Club сгорят {expiryDate} (через {daysLeft} дн.). Успейте записаться на визит и потратить их со скидкой 💅',
 gift:'🎁 Здравствуйте, {name}! Мастер дарит вам +{amount} бонусов AngelNails Club. Баланс: {balance} Б. Срок действия до {expiryDate}.',
 return:'💗 Здравствуйте, {name}! Бонусы по возврату за визит {visit} возвращены: +{amount} Б. Баланс: {balance} Б.',
 cardCreated:'🌸 Здравствуйте, {name}! Ваша карта AngelNails Club готова: {cardNumber}. Баллы начисляются после каждого визита — приятных процедур!'
};
export function loyaltyLayout(kind, settings = {}, data = {}) {
 const raw = settings.templates?.[kind];
 const tpl = cleanText(raw) || loyaltyDefaults[kind] || '';
 const cardNum = String(data.cardNumber || '').replace(/\D/g, '');
 const vars = {
  name: data.name || '',
  visit: data.visit || '',
  amount: data.amount === undefined || data.amount === null ? '' : String(data.amount),
  balance: data.balanceAfter === undefined || data.balanceAfter === null ? '' : String(data.balanceAfter),
  discount: data.discountRub === undefined || data.discountRub === null ? '' : String(data.discountRub),
  expiryDate: data.expiryDate || '',
  daysLeft: data.daysLeft === undefined || data.daysLeft === null ? '' : String(data.daysLeft),
  cardNumber: (cardNum.match(/.{1,4}/g) || []).join(' ')
 };
 return tpl.split('\n')
  .filter(line => !Object.keys(vars).some(k => !vars[k] && line.includes('{'+k+'}')))
  .map(line => line.replace(/\{([^{}]+)\}/g, (m, k) => vars[k] ?? m)).join('\n')
  .replace(/\n{3,}/g, '\n\n').trim();
}
