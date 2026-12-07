const $ = id => document.getElementById(id);
const rub = new Intl.NumberFormat('ru-RU', {style:'currency',currency:'RUB'});
const money = cents => rub.format(cents / 100);
const typeName = {income:'Доход', expense:'Расход'};
const localDay = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth()+1, d.getDate()].map(n => String(n).padStart(2,'0')).join('-');
};
let data;
let activeFilters = new URLSearchParams();
let overviewRequest = 0;
async function api(path, method = 'GET', value) {
  const response = await fetch('/api/' + path, {method, ...(value === undefined ? {} : {
    headers:{'Content-Type':'application/json'}, body:JSON.stringify(value)
  })});
  const result = response.status === 204 ? undefined : await response.json();
  if (!response.ok) {
    const error = new Error(result.error);
    error.status = response.status;
    throw error;
  }
  return result;
}
function el(tag, value = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = value;
  node.className = className;
  return node;
}
function button(title, action, className = 'quiet') {
  const node = el('button', title, className);
  node.type = 'button';
  node.onclick = () => handle(node, action);
  return node;
}
async function handle(node, action, status = $('status')) {
  node.disabled = true;
  status.textContent = '';
  try { await action(); }
  catch (error) {
    if (error.status === 401 && !$('dashboard').hidden) {
      closeModal();
      session();
      $('status').textContent = 'Сессия завершена. Войдите снова.';
    } else status.textContent = error.message || 'Ошибка соединения.';
  } finally { node.disabled = false; }
}
function selectItems(select, rows, empty) {
  const value = select.value;
  select.replaceChildren();
  if (empty !== undefined) select.append(new Option(empty, ''));
  for (const [id,label] of rows) select.append(new Option(label,id));
  if ([...select.options].some(option => option.value === value)) select.value = value;
}
function session(user) {
  $('auth').hidden = !!user;
  $('dashboard').hidden = !user;
  $('identity').hidden = !user;
  $('email').textContent = user?.email ?? '';
  if (!user) {
    data = undefined;
    overviewRequest++;
  }
}
async function openDashboard(user) {
  $('credentials').reset();
  $('filters').reset();
  activeFilters = new URLSearchParams();
  $('month').value = localDay().slice(0,7);
  await refresh();
  session(user);
}
async function refresh(filters = activeFilters) {
  const number = ++overviewRequest;
  const query = new URLSearchParams(filters);
  query.set('month',$('month').value || localDay().slice(0,7));
  const selection = 'query Overview($filters: Filters){ overview(filters:$filters){ month balance totals{income expense} accounts{id name initial balance} categories{id name kind} rows{id account category kind amount day note accountName categoryName} budgets{month category name amount spent} groups{name amount} } }';
  const response = await fetch('/graphql',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({query:selection,variables:{filters:Object.fromEntries(query)}})});
  const payload = await response.json();
  if (!response.ok || payload.errors) {
    throw Object.assign(new Error(payload.error || payload.errors?.[0]?.message || 'Ошибка чтения'),{status:response.status});
  }
  const result = payload.data.overview;
  for (const list of [result.accounts,result.categories,result.rows,result.budgets]) {
    for (const row of list) for (const key of ['id','account','category']) if (key in row) row[key]=Number(row[key]);
  }
  result.breakdown=result.groups.map(group=>[group.name,group.amount]);
  if (number !== overviewRequest) return;
  activeFilters = new URLSearchParams(filters);
  data = result;
  render();
}
function render() {
  $('balance').textContent = money(data.balance);
  $('income').textContent = money(data.totals.income);
  $('expense').textContent = money(data.totals.expense);
  selectItems($('filters').elements.account, data.accounts.map(a=>[a.id,a.name]), 'Все счета');
  selectItems($('filters').elements.category, data.categories.map(c=>[c.id,c.name+' · '+typeName[c.kind]]), 'Все категории');
  const accounts = data.accounts.map(a => {
    const row = el('li');
    const info = el('div', a.name);
    info.append(el('small',money(a.balance)));
    row.append(info, button('Изменить',()=>accountForm(a)));
    return row;
  });
  $('accounts').replaceChildren(...(accounts.length ? accounts : [el('li','Добавьте счёт.','muted')]));
  const breakdown = data.breakdown.map(([name, amount]) => {
    const row = el('li','','chart');
    const caption = el('div');
    caption.append(el('span',name),el('strong',money(amount)));
    const bar = el('progress');
    bar.max = data.totals.expense;
    bar.value = amount;
    bar.setAttribute('aria-label',name);
    row.append(caption,bar);
    return row;
  });
  $('breakdown').replaceChildren(...(breakdown.length ? breakdown : [el('li','По текущему фильтру расходов нет.','muted')]));
  $('operations').replaceChildren(...data.rows.map(item => {
    const row = el('tr');
    const category = el('td',item.categoryName);
    if (item.note) category.append(el('small',item.note));
    const actions = el('td');
    actions.append(button('Изменить',()=>operationForm(item)),
      button('Удалить',()=>remove('operations/'+item.id,'Удалить операцию?'),'danger'));
    row.append(el('td',item.day.split('-').reverse().join('.')),category,el('td',item.accountName),
      el('td',(item.kind==='income'?'+':'−')+money(item.amount),item.kind==='income'?'positive':'negative'),actions);
    return row;
  }));
  $('empty').hidden = !!data.rows.length;
  const budgets = data.budgets.map(b => {
    const row = el('li');
    const values = el('div', b.name);
    values.append(el('small',money(b.spent)+' из '+money(b.amount)));
    if (b.spent > b.amount) values.append(el('small','Превышение на '+money(b.spent-b.amount),'negative'));
    row.append(values, button('Изменить',()=>budgetForm(b)));
    return row;
  });
  $('budgets').replaceChildren(...(budgets.length ? budgets : [el('li','В этом месяце лимитов пока нет.','muted')]));
}
function closeModal() { if ($('modal').open) $('modal').close(); }
function modal(title, ...nodes) {
  $('modal-title').textContent = title;
  $('modal-content').replaceChildren(...nodes);
  if (!$('modal').open) $('modal').showModal();
}
function field(name, title, input) {
  const node = el('label',title);
  input.name = name;
  input.required = true;
  node.append(input);
  return node;
}
function input(value='', type='text', max) {
  const node = el('input');
  node.type = type;
  node.value = value;
  if (max) node.maxLength = max;
  return node;
}
function select(values, value) {
  const node = el('select');
  selectItems(node,values);
  if (value !== undefined) node.value = value;
  return node;
}
function sum(value) {
  const match = /^(-?)(\d{1,10})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error('Введите сумму с точностью до двух знаков после запятой.');
  return (match[1] ? -1 : 1) * (Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2,'0')));
}
function editor(title, fields, save, deleteAction) {
  const form = el('form');
  const error = el('p','','error');
  error.setAttribute('role','alert');
  const submit = el('button','Сохранить');
  const actions = el('div','','actions');
  actions.append(submit);
  if (deleteAction) {
    const del = el('button','Удалить','danger');
    del.type = 'button';
    del.onclick = () => handle(del,deleteAction,error);
    actions.append(del);
  }
  form.append(...fields,actions,error);
  form.onsubmit = event => {
    event.preventDefault();
    handle(submit,async ()=>{
      await save(Object.fromEntries(new FormData(form)));
      closeModal();
      await refresh();
    },error);
  };
  modal(title,form);
}
async function remove(path, question, payload) {
  if (!confirm(question)) return;
  await api(path,'DELETE',payload);
  closeModal();
  await refresh();
}
function accountForm(a) {
  const initial = input(a ? (a.initial/100).toFixed(2) : '0');
  initial.inputMode = 'decimal';
  editor(a?'Изменить счёт':'Новый счёт',[
    field('name','Название',input(a?.name,'text',60)),field('initial','Начальный остаток, ₽',initial)
  ], v=>api(a?'accounts/'+a.id:'accounts',a?'PUT':'POST',{name:v.name,initial:sum(v.initial)}),
  a && (()=>remove('accounts/'+a.id,'Удалить счёт?')));
}
const kinds = [['expense','Расход'],['income','Доход']];
function categories() {
  const list = el('ul','','items');
  list.append(...data.categories.map(c=>{
    const row = el('li');
    row.append(el('span',c.name+' · '+typeName[c.kind]),button('Изменить',()=>categoryForm(c)));
    return row;
  }));
  modal('Категории',button('+ Категория',()=>categoryForm()),list);
}
function categoryForm(c) {
  editor(c?'Изменить категорию':'Новая категория',[
    field('name','Название',input(c?.name,'text',60)),field('kind','Тип',select(kinds,c?.kind))
  ],v=>api(c?'categories/'+c.id:'categories',c?'PUT':'POST',v),
  c && (()=>remove('categories/'+c.id,'Удалить категорию?')));
}
function operationForm(o) {
  if (!data.accounts.length) { accountForm(); return; }
  const type = select(kinds,o?.kind);
  const category = select([]);
  const update = () => selectItems(category,data.categories.filter(c=>c.kind===type.value).map(c=>[c.id,c.name]),'Выберите категорию');
  type.onchange = update;
  update();
  if (o) category.value = o.category;
  const amount = input(o?(o.amount/100).toFixed(2):'');
  amount.inputMode = 'decimal';
  const note = field('note','Комментарий',input(o?.note,'text',240));
  note.lastChild.required = false;
  editor(o?'Изменить операцию':'Новая операция',[
    field('kind','Тип',type),field('account','Счёт',select(data.accounts.map(a=>[a.id,a.name]),o?.account)),
    field('category','Категория',category),field('amount','Сумма, ₽',amount),
    field('day','Дата',input(o?.day ?? localDay(),'date')),note
  ],v=>api(o?'operations/'+o.id:'operations',o?'PUT':'POST',{
    ...v,account:Number(v.account),category:Number(v.category),amount:sum(v.amount)
  }));
}
function budgetForm(b) {
  const options = data.categories.filter(c=>c.kind==='expense').map(c=>[c.id,c.name]);
  if (!options.length) { categoryForm(); return; }
  const month = data.month;
  const category = select(options,b?.category);
  if (b) category.disabled = true;
  const amount = input(b?(b.amount/100).toFixed(2):'');
  amount.inputMode = 'decimal';
  editor('Лимит на '+month,[
    field('category','Категория расходов',category),field('amount','Лимит, ₽',amount)
  ],v=>api('budgets','PUT',{month,category:Number(category.value),amount:sum(v.amount)}),
  b && (()=>remove('budgets','Удалить лимит?',{month,category:b.category})));
}
$('credentials').onsubmit = event => {
  event.preventDefault();
  const submitter = event.submitter ?? event.currentTarget.querySelector('button');
  handle(submitter,async ()=>openDashboard(await api(submitter.value,'POST',Object.fromEntries(new FormData(event.currentTarget)))));
};
$('filters').onsubmit = event => {
  event.preventDefault();
  const submitter = event.submitter ?? event.currentTarget.querySelector('button');
  handle(submitter,()=>refresh(new URLSearchParams(new FormData(event.currentTarget))));
};
$('clear').onclick = () => handle($('clear'),()=>{ $('filters').reset(); return refresh(new URLSearchParams()); });
$('month').onchange = () => handle($('month'),()=>refresh());
$('logout').onclick = () => handle($('logout'),async ()=>{ await api('logout','POST',{}); session(); });
$('new-operation').onclick = () => operationForm();
$('new-account').onclick = () => accountForm();
$('new-budget').onclick = () => budgetForm();
$('categories-button').onclick = categories;
$('close').onclick = closeModal;
try { await openDashboard(await api('me')); }
catch (error) { session(); if(error.status !== 401) $('status').textContent = error.message; }

