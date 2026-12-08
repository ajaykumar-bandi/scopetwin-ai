import fs from 'node:fs';
const read=p=>fs.readFileSync(p,'utf8');const write=(p,s)=>fs.writeFileSync(p,s);
if(!fs.existsSync('server/index.ts')||!fs.existsSync('src/main.tsx')||!fs.existsSync('index.html'))throw Error('Run from your existing project root; expected server/index.ts, src/main.tsx, index.html.');
const [major,minor]=process.versions.node.split('.').map(Number);if(major<22||(major===22&&minor<13))throw Error('Use Node.js 22.13+ or 24 LTS.');
const server=read('server/index.ts'),html=read('index.html');
let next=server;
if(!server.includes('scopeTwinAuth.middleware')){const match=server.match(/\b(?:const|let)\s+(\w+)\s*=\s*express\s*\(\s*\)\s*;?/);if(!match)throw Error('Cannot locate Express app declaration. See README for manual integration. No existing files changed.');const end=match.index+match[0].length;next=`import { scopeTwinAuth } from './scopetwin-auth.mjs';\n`+server.slice(0,end)+`;\n${match[1]}.use(scopeTwinAuth.middleware);\n`+server.slice(end);}
const nextHtml=html.replace(/(src\s*=\s*["'])\/?src\/main\.tsx(["'])/,'$1/src/auth/entry.tsx$2');if(nextHtml===html&&!html.includes('/src/auth/entry.tsx'))throw Error('Cannot locate frontend entry; see README. No existing files changed.');
for(const [p,old,value] of [['server/index.ts',server,next],['index.html',html,nextHtml]])if(old!==value){fs.copyFileSync(p,p+'.pre-auth.bak',fs.constants.COPYFILE_EXCL);write(p,value);}
const ignore=fs.existsSync('.gitignore')?read('.gitignore'):'';const add=['data/','*.pre-auth.bak','.env','.env.*','!.env.example'].filter(s=>!ignore.split(/\r?\n/).includes(s));if(add.length)write('.gitignore',ignore+'\n'+add.join('\n')+'\n');
console.log('Auth integration installed. Restart existing dev servers.');
