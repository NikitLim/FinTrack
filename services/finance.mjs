import {randomBytes} from 'node:crypto';
import {connect,fail,input,json,service} from './http.mjs';
const id=()=>randomBytes(6).readUIntBE(0,6);
function num(v,min=1,max=100000000000){if(!Number.isSafeInteger(v)||v<min||v>max)fail(400,'Недопустимое число');return v;}
function kind(v){if(!['income','expense'].includes(v))fail(400,'Выберите тип');return v;}
function label(v,max,empty=false){if(typeof v!=='string'||(!empty&&!v.trim())||v.trim().length>max)fail(400,'Проверьте текстовое поле');return v.trim();}
function day(v){if(typeof v!=='string'||!/^[1-9]\d{3}-\d\d-\d\d$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail(400,'Некорректная дата');return v;}
function initial(owner){return {_id:owner,version:0,accounts:[{id:id(),name:'Основной счёт',initial:0}],categories:['Зарплата','Продукты','Транспорт','Жильё'].map((name,i)=>({id:id(),name,kind:i?'expense':'income'})),operations:[],budgets:[]};}
export function overview(book,q){
  const from=q.get('from'),to=q.get('to'),month=q.get('month')||new Date().toISOString().slice(0,7);
  day(month+'-01');if(from)day(from);if(to)day(to);if(from&&to&&from>to)fail(400,'Проверьте период');
  const account=q.get('account'),category=q.get('category'),type=q.get('kind');
  if(type)kind(type);
  for(const key of [account,category])if(key)num(Number(key),1,Number.MAX_SAFE_INTEGER);
  const accounts=book.accounts.map(a=>({...a,balance:a.initial}));
  const byAccount=new Map(accounts.map(a=>[a.id,a])), byCategory=new Map(book.categories.map(c=>[c.id,c]));
  const totals={income:0,expense:0},groups=new Map(),monthly=new Map(),rows=[];
  for(const o of book.operations){
    const a=byAccount.get(o.account), c=byCategory.get(o.category);
    a.balance+=o.kind==='income'?o.amount:-o.amount;
    if(o.kind==='expense' && o.day.startsWith(month+'-'))monthly.set(c.id,(monthly.get(c.id)||0)+o.amount);
    if((from&&o.day<from)||(to&&o.day>to)||(account&&a.id!==Number(account))||(category&&c.id!==Number(category))||(type&&o.kind!==type))continue;
    rows.push({...o,accountName:a.name,categoryName:c.name});totals[o.kind]+=o.amount;
    if(o.kind==='expense')groups.set(c.name,(groups.get(c.name)||0)+o.amount);
  }
  rows.sort((a,b)=>b.day.localeCompare(a.day)||b.id-a.id);
  return {rows,accounts,categories:book.categories,totals,month,balance:accounts.reduce((s,a)=>s+a.balance,0),
    breakdown:[...groups].sort((a,b)=>b[1]-a[1]),budgets:book.budgets.filter(b=>b.month===month).map(b=>({...b,name:byCategory.get(b.category).name,spent:monthly.get(b.category)||0}))};
}
function change(book,path,method,v){
  if(path==='/api/budgets' && ['PUT','DELETE'].includes(method)){
    day(String(v.month)+'-01');
    if(!book.categories.some(c=>c.id===v.category&&c.kind==='expense'))fail(400,'Выберите свою категорию расходов');
    const index=book.budgets.findIndex(b=>b.category===v.category&&b.month===v.month);
    if(method==='DELETE'){if(index<0)fail(404,'Лимит не найден');book.budgets.splice(index,1);return [204];}
    const item={category:v.category,month:v.month,amount:num(v.amount)};
    if(index<0)book.budgets.push(item);else book.budgets[index]=item;
    return [200,item];
  }
  const match=/^\/api\/(accounts|categories|operations)(?:\/([1-9]\d*))?$/.exec(path);
  if(!match)fail(404,'Маршрут не найден');
  const [,table,key]=match, list=book[table],keyId=Number(key),index=list.findIndex(x=>x.id===keyId);
  if((key&&!['PUT','DELETE'].includes(method))||(!key&&method!=='POST'))fail(405,'Метод не поддерживается');
  if(key&&index<0)fail(404,'Запись не найдена');
  const inUse=table==='accounts'?book.operations.some(o=>o.account===keyId):
    table==='categories' && (book.operations.some(o=>o.category===keyId)||book.budgets.some(b=>b.category===keyId));
  if(method==='DELETE'){if(inUse)fail(409,'Запись используется');list.splice(index,1);return [204];}
  const item={id:key?keyId:id()};
  if(table==='operations'){
    if(!book.accounts.some(a=>a.id===v.account)||!book.categories.some(c=>c.id===v.category&&c.kind===v.kind))fail(400,'Проверьте счёт и категорию');
    Object.assign(item,{account:v.account,category:v.category,kind:kind(v.kind),day:day(v.day),amount:num(v.amount),note:label(v.note??'',240,true)});
  }else{
    item.name=label(v.name,60);
    if(table==='accounts')item.initial=num(v.initial,-100000000000);
    else {item.kind=kind(v.kind);if(inUse&&list[index].kind!==item.kind)fail(409,'Категория используется');}
    if(list.some(x=>x.id!==keyId&&x.name===item.name&&x.kind===item.kind))fail(409,'Название уже используется');
  }
  if(key)list[index]=item;else list.push(item);
  return [key?200:201,{id:item.id}];
}
export async function finance(){
  const {client,db}=await connect(),books=db.collection('ledgers');
  const server=service(async(req,res,url)=>{
    const owner=req.headers['x-owner'];
    if(typeof owner!=='string'||!/^[a-f0-9]{24}$/.test(owner))fail(403,'Требуется владелец');
    const v=(req.method==='POST'||req.method==='PUT'||url.pathname==='/api/budgets')?await input(req):{};
    for(let n=0;n<12;n++){
      let book=await books.findOne({_id:owner});
      if(!book){book=initial(owner);try{await books.insertOne(book);}catch(e){if(e.code===11000)continue;throw e;}}
      if(url.pathname==='/api/overview'&&req.method==='GET')return json(res,200,overview(book,url.searchParams));
      const [status,result]=change(book,url.pathname,req.method,v);
      const old=book.version++;
      const saved=await books.replaceOne({_id:owner,version:old},book);
      if(saved.modifiedCount)return json(res,status,result);
    }
    fail(409,'Данные менялись одновременно. Повторите действие.');
  },true);
  server.on('close',()=>client.close());return server;
}

