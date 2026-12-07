const url = process.argv[2] || 'http://127.0.0.1:3000/health';
for (let retry=0;retry<30;retry++){
  try{const response=await fetch(url);if(response.ok && (await response.json()).ok)process.exit(0);}catch{}
  await new Promise(resolve=>setTimeout(resolve,1000));
}
process.exit(1);
