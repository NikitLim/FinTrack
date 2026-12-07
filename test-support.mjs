import {randomBytes} from 'node:crypto';
import {MongoClient} from 'mongodb';
import {auth} from './services/auth.mjs';
import {finance} from './services/finance.mjs';
import {gateway} from './services/gateway.mjs';
export const dbName='fintrack_test_'+randomBytes(8).toString('hex');
process.env.DB_NAME=dbName;
process.env.SERVICE_KEY=randomBytes(32).toString('hex');
export async function testStack(){
  const servers=[];
  async function listen(app){
    servers.push(app);
    await new Promise((ok,fail)=>{app.once('error',fail);app.listen(0,'127.0.0.1',ok)});
    return 'http://127.0.0.1:'+app.address().port;
  }
  const a=await listen(await auth()),f=await listen(await finance());
  const url=await listen(gateway(a,f));
  return {url,close:async()=>{for(const srv of servers.reverse())await new Promise(ok=>srv.close(ok));}};
}
export async function clean(){
  const client=await MongoClient.connect(process.env.MONGO_URL||'mongodb://127.0.0.1:27017');
  try{await client.db(dbName).dropDatabase();}finally{await client.close();}
}

