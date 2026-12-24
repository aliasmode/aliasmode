// first2.mjs <chrome> <n> [flags...]: like first.mjs, but the browser starts empty and DevTools navigates (as the app opens a page)
import {spawn} from 'node:child_process'; import {createServer} from 'node:http'; import {mkdtempSync,rmSync,readFileSync,existsSync} from 'node:fs'; import {tmpdir} from 'node:os'; import {join} from 'node:path';
const [chrome,n,...flags]=process.argv.slice(2), sleep=ms=>new Promise(r=>setTimeout(r,ms));
const html=`<!doctype html><meta charset=utf-8><script>
const o=[];const t=()=>{const s=[outerWidth,outerHeight,innerWidth,innerHeight,screenX,screenY,document.visibilityState].join(' ');if(o.at(-1)?.[1]!==s)o.push([Math.round(performance.now()),s])};t();const i=setInterval(t,2);
setTimeout(()=>{clearInterval(i);fetch('/result',{method:'POST',body:JSON.stringify(o)})},800)</script>`;
let got; const s=createServer((q,r)=>{ if(q.method==='POST'){let b='';q.on('data',c=>b+=c);q.on('end',()=>{r.end();got(JSON.parse(b))});return} r.writeHead(200,{'content-type':'text/html'}); r.end(html)}); await new Promise(r=>s.listen(0,'127.0.0.1',r));
for(let k=0;k<+n;k++){ const d=mkdtempSync(join(tmpdir(),'fw-')); const p=new Promise(r=>{got=r}); const c=spawn(chrome,[`--user-data-dir=${d}`,'--remote-debugging-port=0','--no-first-run','--no-default-browser-check','--no-sandbox','--use-mock-keychain',...flags,process.env.START??'about:blank'],{stdio:'ignore',detached:true,env:{...process.env,GOOGLE_API_KEY:'no',GOOGLE_DEFAULT_CLIENT_ID:'no',GOOGLE_DEFAULT_CLIENT_SECRET:'no'}});
 const f=join(d,'DevToolsActivePort'); for(let i=0;i<400&&!existsSync(f);i++) await sleep(20); await sleep(+(process.env.WAIT??0));
 const port=readFileSync(f,'utf8').split('\n')[0]; let t; for(let i=0;i<200&&!t;i++){ t=(await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x=>x.type==='page'); if(!t) await sleep(20); }
 const w=new WebSocket(t.webSocketDebuggerUrl); await new Promise(r=>w.onopen=r); w.send(JSON.stringify({id:1,method:'Page.navigate',params:{url:`http://127.0.0.1:${s.address().port}/`}}));
 const r=await Promise.race([p,sleep(15000).then(()=>'none')]); console.log(JSON.stringify(r)); w.close(); try{process.kill(-c.pid,'SIGKILL')}catch{}; await sleep(300); rmSync(d,{recursive:true,force:true,maxRetries:5,retryDelay:300}); }
s.close(); process.exit(0)
