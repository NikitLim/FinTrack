import {randomBytes,createHash,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {connect,fail,input,json,service} from './http.mjs';
const derive=promisify(scrypt);
const digest=value=>createHash('sha256').update(value).digest('hex');
export async function auth(){
  const {client,db}=await connect();
  const users=db.collection('users'), sessions=db.collection('sessions');
  await users.createIndex({email:1},{unique:true});
  await sessions.createIndex({expires:1},{expireAfterSeconds:0});
  const server=service(async(req,res,url)=>{
    const token=/(?:^|;\s*)ft=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
    const cookie=(v,age)=>'ft='+v+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+age+(process.env.SECURE_COOKIE==='1'?'; Secure':'');
    if(req.method==='POST' && ['/api/login','/api/register'].includes(url.pathname)){
      const v=await input(req),email=String(v.email || '').trim().toLowerCase();
      if(email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof v.password!=='string' || v.password.length<8 || v.password.length>128)fail(400,'Проверьте email и пароль (8–128 символов)');
      const register=url.pathname.endsWith('register');
      let user=await users.findOne({email});
      const salt=user?.salt || randomBytes(16).toString('hex');
      const key=await derive(v.password,salt,64);
      if(register){
        try{const r=await users.insertOne({email,salt,hash:key.toString('hex')});user={_id:r.insertedId,email};}
        catch(e){if(e.code===11000)fail(409,'Email уже зарегистрирован');throw e;}
      }else if(!user || !timingSafeEqual(key,Buffer.from(user.hash,'hex')))fail(401,'Неверный email или пароль');
      const next=randomBytes(32).toString('hex');
      await sessions.insertOne({_id:digest(next),owner:user._id.toString(),email,expires:new Date(Date.now()+86400000)});
      if(token)await sessions.deleteOne({_id:digest(token)});
      res.setHeader('Set-Cookie',cookie(next,86400));
      return json(res,register?201:200,{email});
    }
    const session=token && await sessions.findOne({_id:digest(token),expires:{$gt:new Date()}});
    if(!session)fail(401,'Войдите в аккаунт');
    if(req.method==='GET' && url.pathname==='/api/me')return json(res,200,{email:session.email,owner:session.owner});
    if(req.method==='POST' && url.pathname==='/api/logout'){
      await input(req);await sessions.deleteOne({_id:session._id});res.setHeader('Set-Cookie',cookie('',0));return json(res,204);
    }
    fail(404,'Маршрут не найден');
  },true);
  server.on('close',()=>client.close());
  return server;
}

