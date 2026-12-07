import {gateway} from './gateway.mjs';
import {auth} from './auth.mjs';
import {finance} from './finance.mjs';
const role=process.argv[2];
if(!process.env.SERVICE_KEY)throw new Error('SERVICE_KEY is required');
const ports={gateway:3000,auth:3101,finance:3102};
const app=role==='gateway'?gateway(process.env.AUTH_URL||'http://127.0.0.1:3101',process.env.FINANCE_URL||'http://127.0.0.1:3102'):role==='auth'?await auth():await finance();
app.listen(Number(process.env.PORT??ports[role]),process.env.HOST||'127.0.0.1',()=>console.log(role+' listening on '+app.address().port));

