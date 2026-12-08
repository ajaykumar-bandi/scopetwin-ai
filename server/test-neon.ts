import 'dotenv/config';
import { neon } from '@neondatabase/serverless';
async function test() {
 try {
 const url=process.env.DATABASE_URL;
 if(!url) throw new Error('Missing DATABASE_URL');
 const sql=neon(url);
 console.log(await sql`SELECT current_database() AS database`);
 console.log(await sql`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('auth_users','auth_sessions')`);
 console.log('Neon connection successful');
 } catch(e) {console.error('Neon connection failed:', e instanceof Error ? e.name : 'Unknown error'); process.exitCode=1;}
}
void test();
