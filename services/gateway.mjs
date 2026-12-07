import {readFileSync} from 'node:fs';
import {buildSchema,graphql} from 'graphql';
import {fail,input,internalHeaders,json,service,upstream} from './http.mjs';
const schema=buildSchema(readFileSync(new URL('./schema.graphql',import.meta.url),'utf8'));
const files=new Map([['/',['index.html','text/html']],['/style.css',['style.css','text/css']],['/client.js',['client.js','text/javascript']]]);
export function gateway(authURL,financeURL){
  return service(async(req,res,url)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    if(req.headers['sec-fetch-site']==='cross-site'||(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host))fail(403,'Недопустимый источник');
    if(files.has(url.pathname)&&req.method==='GET'){
      const [name,mime]=files.get(url.pathname);res.setHeader('Content-Type',mime+'; charset=utf-8');
      return res.end(readFileSync(new URL('../public/'+name,import.meta.url)));
    }
    const headers={...internalHeaders(),cookie:req.headers.cookie||''};
    async function proxy(target){
      const options={headers,method:req.method};
      if(req.method==='POST'||req.method==='PUT'||(req.method==='DELETE'&&req.headers['content-type']))options.body=JSON.stringify(await input(req));
      const response=await upstream(target,options);
      if(response.headers.has('set-cookie'))res.setHeader('Set-Cookie',response.headers.get('set-cookie'));
      return json(res,response.status,response.status===204?undefined:await response.json());
    }
    if(['/api/register','/api/login','/api/logout','/api/me'].includes(url.pathname))return proxy(authURL+url.pathname);
    if(!url.pathname.startsWith('/api/')&&url.pathname!=='/graphql')fail(404,'Маршрут не найден');
    const who=await upstream(authURL+'/api/me',{headers});
    if(!who.ok)fail(who.status,'Войдите в аккаунт');
    headers['x-owner']=(await who.json()).owner;
    delete headers.cookie;
    if(url.pathname==='/graphql'){
      if(req.method!=='POST')fail(405,'Используйте POST');
      const {query,variables,operationName}=await input(req);
      if(typeof query!=='string')fail(400,'Требуется GraphQL-запрос');
      const rootValue={overview:async({filters={}})=>{
        const search=new URLSearchParams(Object.entries(filters||{}).filter(([,v])=>v!=null));
        const r=await upstream(financeURL+'/api/overview?'+search,{headers});
        const data=await r.json();if(!r.ok)throw new Error(data.error);
        return {...data,groups:data.breakdown.map(([name,amount])=>({name,amount}))};
      }};
      return json(res,200,await graphql({schema,source:query,variableValues:variables,operationName,rootValue}));
    }
    return proxy(financeURL+url.pathname+url.search);
  });
}

