import {useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import './auth.css';
type User={id:string;name:string;email:string};
async function api(path:string,body?:object){const r=await fetch('/api/auth/'+path,{credentials:'same-origin',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});let data; try { data=await r.json(); } catch { throw Error('API unavailable (HTTP '+r.status+'). Check backend deployment.'); }if(!r.ok)throw Error(data.message||'Request failed');return data;}
function Login({onLogin}:{onLogin:(u:User)=>void}){const [register,setRegister]=useState(false),[name,setName]=useState(''),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[show,setShow]=useState(false),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');return <main className="sta-page"><section className="sta-brand"><div className="sta-logo">ScopeTwin <b>AI</b></div><div className="sta-orb" aria-hidden="true"><i/><i/><i/></div><h1>Clarity before you build.</h1><p>One request. Multiple possibilities. One clear scope.</p></section><section className="sta-panel"><form onSubmit={async e=>{e.preventDefault();setBusy(true);setMsg('');try{const data=await api(register?'register':'login',register?{name,email,password}:{email,password});if(register){setRegister(false);setPassword('');setMsg('Account created. Sign in.');}else onLogin(data.user);}catch(e){setMsg(e instanceof Error?e.message:'Connection failed');}finally{setBusy(false);}}}><small>PRIVATE WORKSPACE</small><h2>{register?'Create your account':'Welcome back'}</h2><p>{register?'Start clarifying your projects.':'Sign in to continue.'}</p>{register&&<label>Full name<input required minLength={2} maxLength={100} autoComplete="name" value={name} onChange={e=>setName(e.target.value)}/></label>}<label>Email<input type="email" required maxLength={254} autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input type={show?'text':'password'} required minLength={8} maxLength={256} autoComplete={register?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="sta-link" type="button" onClick={()=>setShow(v=>!v)}>{show?'Hide':'Show'} password</button>{msg&&<p role="status" className="sta-message">{msg}</p>}<button className="sta-primary" disabled={busy}>{busy?'Please wait…':register?'Create account':'Sign in'}</button><button type="button" disabled={busy} className="sta-link" onClick={()=>{setRegister(v=>!v);setMsg('');}}>{register?'Already registered? Sign in':'New here? Create account'}</button><p className="sta-note">Local account system. Email ownership is not verified.</p></form></section></main>}
const rootElement=document.getElementById('root');if(!rootElement)throw Error('Root element missing');
const root=createRoot(rootElement);
function clearWorkspace(){try{for(const storage of [sessionStorage,localStorage])for(let i=storage.length-1;i>=0;i--){const k=storage.key(i);if(k&&/scopetwin/i.test(k))storage.removeItem(k);}}catch{}}
function launch(user: User) {
  const identity = sessionStorage.getItem("sta-user");

  if (identity !== user.id) {
    clearWorkspace();
  }

  sessionStorage.setItem("sta-user", user.id);

  root.unmount();

  void import("../main").catch(() => {
    if (rootElement) {
      if(rootElement){rootElement.textContent =
        "Workspace failed to load. Refresh to retry.";}
    }
  });
}
function Gate(){const [ready,setReady]=useState(false);useEffect(()=>{let active=true;api('me').then(d=>{if(active)launch(d.user);}).catch(()=>{if(active){clearWorkspace();setReady(true);}});return()=>{active=false;};},[]);return ready?<Login onLogin={launch}/>:<div className="sta-loading">Checking your session…</div>}
root.render(<Gate/>);
