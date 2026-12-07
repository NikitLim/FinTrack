import {createServer} from 'node:http';
import {MongoClient} from 'mongodb';
export function fail(status,message){throw Object.assign(new Error(message),{status});}
export async function connect(){
  const client=new MongoClient(process.env.MONGO_URL || 'mongodb://127.0.0.1:27017',{serverSelectionTimeoutMS:5000});
  await client.connect();
  return {client,db:client.db(process.env.DB_NAME || 'fintrack')};
}
export function json(res,status,data){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(data===undefined?undefined:JSON.stringify(data));
}
export async function input(req){
  if(!req.headers['content-type']?.startsWith('application/json')) fail(415,'Ожидается JSON');
  let size=0; const chunks=[];
  for await(const part of req){size+=part.length;if(size>32768)fail(413,'Запрос слишком большой');chunks.push(part);}
  try{const v=JSON.parse(Buffer.concat(chunks).toString());if(v && typeof v==='object' && !Array.isArray(v))return v;}catch{}
  fail(400,'Некорректный JSON');
}
export function service(handler,internal=false){
  return createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://localhost');
      if(url.pathname==='/health')return json(res,200,{ok:true});
      if(internal && (!process.env.SERVICE_KEY || req.headers['x-service-key']!==process.env.SERVICE_KEY))fail(403,'Внутренний маршрут');
      await handler(req,res,url);
    }catch(e){if(!e.status)console.error(e.message);json(res,e.status || 500,{error:e.status?e.message:'Ошибка сервера'});}
  });
}
export async function upstream(url,options){
  try{return await fetch(url,{...options,signal:AbortSignal.timeout(6000),redirect:'error'});}
  catch{fail(503,'Сервис временно недоступен');}
}
export const internalHeaders=()=>({'x-service-key':process.env.SERVICE_KEY,'content-type':'application/json'});

