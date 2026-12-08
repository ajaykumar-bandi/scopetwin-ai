# ScopeTwin AI — Local authentication add-on

Requires Node.js 22.13+ (prefer 24 LTS), existing React/Vite frontend with `src/main.tsx` as entry, and Express backend `server/index.ts`. Uses built-in SQLite, scrypt and random revocable sessions; no new npm packages, no external auth provider, no API key. Existing backend dependencies must already be installed. SQLite is experimental on some Node 22 releases.

## Windows PowerShell
Stop existing development servers (Ctrl+C). Save this ZIP to Downloads. Open PowerShell and run:

```powershell
cd "$env:USERPROFILE\Desktop\ScopeTwin AI\ScopeTwin_AI_Frontend"
node -v
Expand-Archive -LiteralPath "$env:USERPROFILE\Downloads\ScopeTwin_Auth_Addon.zip" -DestinationPath . -Force
node scripts/install-auth.mjs
node scripts/test-auth.mjs
```

Installer changes only `server/index.ts`, `index.html`, and `.gitignore`; backs up the first two. It inserts the auth middleware directly after the Express app declaration, and replaces the HTML entry with a gate that loads your existing main.tsx only after authentication. If your source structure differs, installer stops rather than guessing. Back up your project first. It doesn't alter your existing CSS or AI engine files. It assumes the existing Vite proxy forwards `/api` to port 3001. If missing, merge `server: { proxy: { '/api': 'http://localhost:3001' } }` into the existing Vite config (do not overwrite other settings). If Vite uses another port, add `AUTH_ORIGINS=http://localhost:YOUR_PORT,http://127.0.0.1:YOUR_PORT` to `.env` and restart the backend. Use the same hostname consistently. No JWT secret needed.

Run your existing combined dev command if configured. Otherwise open two terminals in project root: `npx tsx server/index.ts` and `npm run dev` (if dev already runs both, only use it). Open the URL Vite prints. Check registration, login, reload, logout, login with second account. `npm run build` verifies frontend integration. A floating account control gives logout. Existing landing page is shown after sign-in. No guest bypass in this add-on.

## Manual integration if installer cannot locate code
Add `import { scopeTwinAuth } from './scopetwin-auth.mjs';` to `server/index.ts`. Immediately after `const app = express()` (or equivalent) add `app.use(scopeTwinAuth.middleware);` before API routes. In `index.html`, replace the original script source `/src/main.tsx` with `/src/auth/entry.tsx`. Add `data/` and `*.pre-auth.bak` to `.gitignore`. Do not overwrite server files. If current frontend entry differs, adjust the dynamic import `../main` in the new gate to match original entry. If your app uses different API routes, extend the protected route match in the middleware. Existing custom CORS, auth middleware, or routing may require adaptation.

## Storage and limitations
`data/scopetwin.db` holds `auth_users` (unique ID, name, email, scrypt hash, timestamps) and `auth_sessions` (hashed random session tokens, expiry). Never stores plaintext passwords. Cookies are HttpOnly, SameSite Strict, Secure in production; logout revokes sessions. Local database persists across server restarts. Account storage only, not per-user saved project history. The gate clears browser keys containing `scopetwin` on account change and logout (including original demo key); audit newer frontend storage keys and API endpoints before public use. Existing routes `/api/analyze` and `/api/clarify` are protected; other private endpoints need explicit checks. Local rate limiting is per process. No email verification, password recovery, MFA, or public deployment hardening. Use HTTPS and correct AUTH_ORIGINS in production, and a persistent server disk; Vercel serverless filesystem is not a persistent SQLite store. Do not deploy this local account system as-is to Vercel. No automatic migration from the earlier proposed bcrypt/JWT implementation; if you already implemented that code, reconcile before installing.

## Tests
`node scripts/test-auth.mjs` runs 10 isolated backend assertions with a temporary database and real HTTP calls, no Gemini quota. Latest local ScopeTwin code was not available for an integrated build/browser test. Original frontend entry was inspected; compatibility with later changes is not guaranteed.

Rollback: stop servers; restore `server/index.ts.pre-auth.bak` and `index.html.pre-auth.bak` to their original names. The database remains; don't delete it unless you intend to remove stored accounts.
