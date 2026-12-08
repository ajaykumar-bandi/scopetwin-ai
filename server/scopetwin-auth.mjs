import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
const scrypt = promisify(scryptCb);
const hash = token => createHash('sha256').update(token).digest('hex');
const cookieName = 'scopetwin_session';
const lifetime = 86400;
export function createScopeTwinAuth({ directory = resolve('data'), secure = process.env.NODE_ENV === 'production', origins = (process.env.AUTH_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:3001,http://127.0.0.1:3001').split(',').map(x=>x.trim()) } = {}) {
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(resolve(directory, 'scopetwin.db'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS auth_users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL, last_login TEXT);
    CREATE TABLE IF NOT EXISTS auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);`);
  const attempts = new Map();
  const dummySalt = randomBytes(16).toString('hex');
  const cookie = (token, age) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure?'; Secure':''}`;
  const readToken = req => (req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1) || '';
  const userFor = req => {const token=readToken(req); if(!/^[a-f0-9]{64}$/.test(token)) return null; return db.prepare('SELECT u.id,u.name,u.email,u.created_at,u.last_login FROM auth_users u JOIN auth_sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>?').get(hash(token),Date.now()) || null;};
  const send = (res,status,data) => {res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(data));};
  async function body(req) {if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) throw Object.assign(new Error('JSON required'),{status:415}); if(req.body!==undefined)return req.body; let size=0; const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>16384)throw Object.assign(new Error('Request too large'),{status:413});chunks.push(chunk);}try{return JSON.parse(Buffer.concat(chunks).toString());}catch{throw Object.assign(new Error('Invalid JSON'),{status:400});}}
  function limited(key, max=15) {const now=Date.now(); for(const [k,v] of attempts)if(v.until<now)attempts.delete(k);if(attempts.size>=10000&&!attempts.has(key))return true;const v=attempts.get(key)||{count:0,until:now+900000};v.count++;attempts.set(key,v);return v.count>max;}
  async function handle(req,res,next) {
    const path = (req.originalUrl || req.url || '').split('?')[0];
    if(!path.startsWith('/api/auth/') && !/^\/api\/(analyze|clarify)(?:\/|$)/.test(path))return next();
    try {
      if(!path.startsWith('/api/auth/')) {if(!['GET','HEAD','OPTIONS'].includes(req.method)&&!origins.includes(req.headers.origin))return send(res,403,{message:'Origin not allowed'});const user=userFor(req);if(!user)return send(res,401,{message:'Sign in first'});req.scopeTwinUser=user;return next();}
      if(req.method==='POST'&&!origins.includes(req.headers.origin))return send(res,403,{message:'Origin not allowed'});
      if(path==='/api/auth/me'&&req.method==='GET'){const user=userFor(req);return send(res,user?200:401,user?{user}:{message:'Not signed in'});}
      if(path==='/api/auth/logout'&&req.method==='POST'){const token=readToken(req);if(token)db.prepare('DELETE FROM auth_sessions WHERE token_hash=?').run(hash(token));res.setHeader('Set-Cookie',cookie('',0));return send(res,200,{message:'Signed out'});}
      if(req.method!=='POST'||!['/api/auth/register','/api/auth/login'].includes(path))return send(res,404,{message:'Not found'});
      if(limited('ip:'+ (req.socket.remoteAddress||'unknown'),30))return send(res,429,{message:'Too many attempts. Try again later.'});
      const b=await body(req);const email=typeof b?.email==='string'?b.email.trim().toLowerCase():'';const password=b?.password;const name=typeof b?.name==='string'?b.name.trim():'';
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||typeof password!=='string'||password.length<8||Buffer.byteLength(password)>256)return send(res,400,{message:'Enter a valid email and password (8–256 bytes).'});
      if(limited('email:'+email))return send(res,429,{message:'Too many attempts. Try again later.'});
      if(path.endsWith('/register')) {if(name.length<2||name.length>100)return send(res,400,{message:'Enter a name of 2–100 characters'});const salt=randomBytes(16).toString('hex');const key=await scrypt(password,salt,64);try{db.prepare('INSERT INTO auth_users(id,name,email,password_hash,created_at) VALUES(?,?,?,?,?)').run(randomBytes(16).toString('hex'),name,email,salt+':'+key.toString('hex'),new Date().toISOString());}catch(e){if(String(e.message).includes('UNIQUE constraint'))return send(res,409,{message:'Unable to register with this email'});throw e;}return send(res,201,{message:'Account created. Sign in.'});}
      const u=db.prepare('SELECT * FROM auth_users WHERE email=?').get(email);const [salt,expected]=u?u.password_hash.split(':'):[dummySalt,'00'.repeat(64)];const key=await scrypt(password,salt,64);if(!timingSafeEqual(key,Buffer.from(expected,'hex'))||!u)return send(res,401,{message:'Invalid email or password'});
      const old=readToken(req);if(old)db.prepare('DELETE FROM auth_sessions WHERE token_hash=?').run(hash(old));db.prepare('DELETE FROM auth_sessions WHERE expires_at<=?').run(Date.now());const token=randomBytes(32).toString('hex');db.prepare('INSERT INTO auth_sessions VALUES(?,?,?)').run(hash(token),u.id,Date.now()+lifetime*1000);db.prepare('UPDATE auth_users SET last_login=? WHERE id=?').run(new Date().toISOString(),u.id);res.setHeader('Set-Cookie',cookie(token,lifetime));return send(res,200,{user:{id:u.id,name:u.name,email:u.email}});
    }catch(e){return send(res,e.status||500,{message:e.status?e.message:'Authentication service error'});}
  }
  return { middleware(req,res,next){void handle(req,res,next);}, close(){db.close();} };
}
if (existsSync('.env')) process.loadEnvFile('.env');
export const scopeTwinAuth = createScopeTwinAuth();
