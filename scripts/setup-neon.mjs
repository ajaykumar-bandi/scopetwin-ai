import 'dotenv/config';
import { neon } from '@neondatabase/serverless';
const url=process.env.DATABASE_URL;
try {
 if(!url)throw new Error('Missing DATABASE_URL');
 const sql=neon(url);
 await sql`CREATE TABLE IF NOT EXISTS auth_users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), last_login TIMESTAMPTZ)`;
 await sql`CREATE TABLE IF NOT EXISTS auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE, expires_at BIGINT NOT NULL)`;
 await sql`CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id)`;
 await sql`CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at)`;
 await sql`SELECT id,name,email,password_hash,created_at,last_login FROM auth_users LIMIT 0`;
 await sql`SELECT token_hash,user_id,expires_at FROM auth_sessions LIMIT 0`;
 console.log('Neon connection and authentication tables OK.');
 console.log(await sql`SELECT COUNT(*) AS total_users FROM auth_users`);
} catch(e) {console.error('Neon setup failed:', e.code || e.name, !url?'DATABASE_URL missing':'Check connection string, database permissions and table schema.'); process.exitCode=1;}
