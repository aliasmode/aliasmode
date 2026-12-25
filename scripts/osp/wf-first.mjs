// first.mjs <chrome> <n> [flags...]: outer/inner/screen numbers of the first script, n starts with the address on the command line
import {spawn} from 'node:child_process'; import {createServer} from 'node:http'; import {mkdtempSync,rmSync} from 'node:fs'; import {tmpdir} from 'node:os'; import {join} from 'node:path';
const [chrome,n,...flags]=process.argv.slice(2);
const html=`<!doctype html><meta charset=utf-8><script>
const o=[];const t=()=>{const s=[outerWidth,outerHeight,innerWidth,innerHeight,screenX,screenY].join(' ');if(o.at(-1)?.[1]!==s)o.push([Math.round(performance.now()),s])};t();const i=setInterval(t,2);
setTimeout(()=>{clearInterval(i);fetch('/result',{method:'POST',body:JSON.stringify(o)})},1200)</script>`;
let got; const s=createServer((q,r)=>{ if(q.method==='POST'){let b='';q.on('data',c=>b+=c);q.on('end',()=>{r.end();got(JSON.parse(b))});return} r.writeHead(200,{'content-type':'text/html'}); r.end(html)}); await new Promise(r=>s.listen(0,'127.0.0.1',r));
for(let k=0;k<+n;k++){ const d=mkdtempSync(join(tmpdir(),'fw-')); const p=new Promise(r=>{got=r}); const c=spawn(chrome,[`--user-data-dir=${d}`,'--no-first-run','--no-default-browser-check','--no-sandbox','--use-mock-keychain',...flags,`http://127.0.0.1:${s.address().port}/`],{stdio:'ignore',detached:true,env:{...process.env,GOOGLE_API_KEY:'no',GOOGLE_DEFAULT_CLIENT_ID:'no',GOOGLE_DEFAULT_CLIENT_SECRET:'no'}});
 const r=await Promise.race([p,new Promise(r=>setTimeout(()=>r('none'),20000))]); console.log(JSON.stringify(r)); try{process.kill(-c.pid,'SIGKILL')}catch{}; await new Promise(r=>setTimeout(r,300)); rmSync(d,{recursive:true,force:true,maxRetries:5,retryDelay:300}); }
s.close(); process.exit(0)
