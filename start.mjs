import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
const key=process.env.SERVICE_KEY||randomBytes(32).toString('hex');
const children=['auth','finance','gateway'].map(role=>spawn(process.execPath,['services/run.mjs',role],{
  env:{...process.env,SERVICE_KEY:key,PORT:role==='gateway'?(process.env.PORT||3000):role==='auth'?3101:3102},stdio:'inherit',windowsHide:true
}));
let stopping=false;
function stop(code){
  if(stopping)return;
  stopping=true;process.exitCode=code;
  for(const child of children)child.kill();
}
for(const child of children)child.on('exit',code=>stop(code??1));
process.on('SIGINT',()=>stop(0));process.on('SIGTERM',()=>stop(0));

