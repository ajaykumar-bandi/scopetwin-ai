import { useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import './workspace-account.css';
type User={id:string;name:string;email:string};
export default function WorkspaceAccount(){
 const [user,setUser]=useState<User|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 useEffect(()=>{const controller=new AbortController();fetch('/api/auth/me',{credentials:'same-origin',signal:controller.signal,cache:'no-store'}).then(async r=>{if(!r.ok)throw Error('Account unavailable');return r.json()}).then(d=>setUser(d.user)).catch(e=>{if(e.name!=='AbortError')setError('Account unavailable')});return()=>controller.abort()},[]);
 async function logout(){if(!window.confirm('Sign out of your workspace?'))return;setBusy(true);setError('');try{const r=await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});if(!r.ok)throw Error('Logout failed');for(const store of [localStorage,sessionStorage])for(let i=store.length-1;i>=0;i--){const k=store.key(i);if(k&&/scopetwin/i.test(k))store.removeItem(k)}sessionStorage.removeItem('sta-user');location.replace(location.pathname)}catch{setBusy(false);setError('Unable to sign out. Try again.')}}
 const initials=user?.name.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase()||'U';
 return <section className="st-workspace-account" aria-label="Account"><div className="st-account-profile"><span className="st-account-avatar" aria-hidden="true">{initials}</span><div className="st-account-info"><strong>{user?.name||'Account'}</strong><small>{user?.email||'Personal workspace'}</small></div></div><button type="button" className="st-account-logout" disabled={busy} onClick={logout} title="Sign out"><LogOut size={17}/><span>{busy?'Signing out…':'Sign out'}</span></button>{error&&<small role="alert">{error}</small>}</section>
}
