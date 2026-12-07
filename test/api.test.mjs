import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createApp } from '../server.mjs';

let server, base, directory, database;
const secrets = {email:'test@example.test', password:'password-test-01'};
let session, other, item, account, food, salary;
async function start() {
  server = createApp(database);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  base = 'http://127.0.0.1:' + server.address().port;
}
async function stop() {
  const close = once(server,'close');
  server.close();
  await close;
}
async function call(path, status, cookie, method = 'GET', value) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (value !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + path,{method,headers,body:JSON.stringify(value)});
  const data = r.status === 204 ? undefined : await r.json();
  assert.equal(r.status,status,JSON.stringify(data));
  return {data,cookie:r.headers.get('set-cookie')?.split(';')[0],r};
}
const overview = (cookie = session, suffix = '') => call('/api/overview'+suffix,200,cookie).then(r=>r.data);
const expense = (overrides = {}) => ({account,category:food,kind:'expense',amount:1234,day:'2026-12-05',note:'Покупка',...overrides});

before(async ()=>{
  directory = await mkdtemp(join(tmpdir(),'fintrack-'));
  database = join(directory,'test.db');
  await start();
});
after(async ()=>{ await stop(); await rm(directory,{force:true,recursive:true}); });

test('T01 — клиент, закрытый API, регистрация и cookie',async ()=>{
  const page = await fetch(base+'/');
  assert.match(await page.text(),/FinTrack/);
  assert.match(page.headers.get('content-type'),/text\/html/);
  await call('/api/overview',401);
  const a = await call('/api/register',201,null,'POST',secrets);
  session = a.cookie;
  assert.match(a.r.headers.get('set-cookie'),/HttpOnly; SameSite=Strict; Max-Age=86400/);
  other = (await call('/api/register',201,null,'POST',{...secrets,email:'second@example.test'})).cookie;
  await call('/api/register',409,null,'POST',secrets);
  const d = await overview();
  food = d.categories.find(c=>c.name==='Продукты').id;
  salary = d.categories.find(c=>c.kind==='income').id;
});

test('T02 — создание и изменение счета и категории',async ()=>{
  account = (await call('/api/accounts',201,session,'POST',{name:'Карта',initial:10000})).data.id;
  await call('/api/accounts/'+account,200,session,'PUT',{name:'Дебетовая карта',initial:12345});
  const c = (await call('/api/categories',201,session,'POST',{name:'Дом',kind:'expense'})).data.id;
  await call('/api/categories/'+c,200,session,'PUT',{name:'Ремонт',kind:'expense'});
  const d = await overview();
  assert.equal(d.accounts.find(a=>a.id===account).name,'Дебетовая карта');
  assert.equal(d.categories.find(x=>x.id===c).name,'Ремонт');
  await call('/api/categories/'+c,204,session,'DELETE');
});

test('T03 — создание дохода и расхода, баланс с точностью до копейки',async ()=>{
  item = (await call('/api/operations',201,session,'POST',expense())).data.id;
  await call('/api/operations',201,session,'POST',expense({category:salary,kind:'income',amount:10001,day:'2026-11-30'}));
  const d = await overview();
  assert.equal(d.balance,21112);
  assert.deepEqual(d.totals,{income:10001,expense:1234});
  assert.deepEqual(d.breakdown,[['Продукты',1234]]);
});

test('T04 — фильтры по периоду, счету, категории и типу',async ()=>{
  const d = await overview(session,'?from=2026-12-01&to=2026-12-05&account='+account+'&category='+food+'&kind=expense');
  assert.deepEqual(d.rows.map(r=>r.id),[item]);
  assert.equal(d.totals.income,0);
  assert.equal(d.balance,21112);
  assert.equal((await overview(session,'?from=2026-12-06')).rows.length,0);
});

test('T05 — валидация суммы, даты, типа категории и диапазона',async ()=>{
  for (const patch of [{amount:0},{amount:1.5},{day:'2026-02-29'},{category:salary}]) {
    await call('/api/operations',400,session,'POST',expense(patch));
  }
  await call('/api/overview?from=2026-12-31&to=2026-12-01',400,session);
  await call('/api/accounts/'+account,409,session,'DELETE');
  await call('/api/categories/'+food,409,session,'DELETE');
  assert.equal((await overview()).rows.length,2);
});

test('T06 — изоляция при просмотре, записи, обновлении и удалении',async ()=>{
  const d = await overview(other);
  assert.equal(d.rows.length,0);
  assert.equal(d.balance,0);
  await call('/api/operations/'+item,404,other,'PUT',expense());
  await call('/api/operations/'+item,404,other,'DELETE');
  await call('/api/accounts/'+account,404,other,'DELETE');
  await call('/api/operations',400,other,'POST',expense());
  await call('/api/budgets',400,other,'PUT',{month:'2026-12',category:food,amount:900});
});

test('T07 — редактирование и удаление операции, бюджет и пересчёт',async ()=>{
  await call('/api/budgets',200,session,'PUT',{month:'2026-12',category:food,amount:2000});
  await call('/api/operations/'+item,200,session,'PUT',expense({amount:2321}));
  const d = await overview(session,'?month=2026-12');
  assert.equal(d.balance,20025);
  assert.equal(d.budgets[0].spent,2321);
  assert.equal(d.budgets[0].amount,2000);
  await call('/api/operations/'+item,204,session,'DELETE');
  assert.equal((await overview(session,'?month=2026-12')).budgets[0].spent,0);
  await call('/api/budgets',204,session,'DELETE',{month:'2026-12',category:food});
  assert.equal((await overview()).balance,22346);
});

test('T08 — сохранение данных после открытия сервера заново, выход и вход',async ()=>{
  await stop();
  await start();
  assert.equal((await overview()).balance,22346);
  await call('/api/logout',204,session,'POST',{});
  await call('/api/me',401,session);
  await call('/api/login',401,null,'POST',{...secrets,password:'incorrect-password'});
  session = (await call('/api/login',200,null,'POST',secrets)).cookie;
  assert.equal((await overview()).rows.length,1);
});

test('T09 — локальный замер p95 (1 клиент, 300 операций, 30 запросов)',async t=>{
  for (let i=0;i<299;i++) await call('/api/operations',201,session,'POST',expense());
  assert.equal((await overview()).rows.length,300);
  const durations = [];
  for (let i=0;i<30;i++) {
    const start = performance.now();
    const d = await overview();
    durations.push(performance.now()-start);
    assert.equal(d.rows.length,300);
  }
  durations.sort((a,b)=>a-b);
  const p95 = durations[Math.ceil(durations.length*0.95)-1];
  t.diagnostic('p95 = ' + p95.toFixed(2) + ' ms');
  assert.ok(p95 < 2000, 'Локальный p95 должен быть меньше 2000 мс');
});

