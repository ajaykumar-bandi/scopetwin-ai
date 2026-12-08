
import 'dotenv/config';
import { neon } from '@neondatabase/serverless';
import {
  randomBytes,
  createHash,
  scrypt as scryptCb,
  timingSafeEqual
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);

const hash = token =>
  createHash('sha256').update(token).digest('hex');

const cookieName = 'scopetwin_session';
const lifetime = 86400;

export function createScopeTwinAuth({
  databaseUrl = process.env.DATABASE_URL,
  secure = process.env.NODE_ENV === 'production',
  origins = (
    process.env.AUTH_ORIGINS ||
    'http://localhost:5173,http://localhost:3001'
  ).split(',').map(x => x.trim())
} = {}) {

  const sql = databaseUrl ? neon(databaseUrl) : null;
  const attempts = new Map();
  const dummySalt = randomBytes(16).toString('hex');

  const cookie = (token, age) =>
    `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;

  const readToken = req =>
    (req.headers.cookie || '')
      .split(';')
      .map(x => x.trim())
      .find(x => x.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1) || '';

  function send(res, status, data) {
    res.statusCode = status;
    res.setHeader(
      'Content-Type',
      'application/json; charset=utf-8'
    );
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(data));
  }

  async function userFor(req) {
    const token = readToken(req);

    if (!/^[a-f0-9]{64}$/.test(token)) {
      return null;
    }

    const rows = await sql`
      SELECT u.id, u.name, u.email,
             u.created_at, u.last_login
      FROM auth_users u
      JOIN auth_sessions s ON s.user_id = u.id
      WHERE s.token_hash = ${hash(token)}
        AND s.expires_at > ${Date.now()}
    `;

    return rows[0] || null;
  }

  async function body(req) {
    if (!/^application\/json(?:;|$)/i.test(
      req.headers['content-type'] || ''
    )) {
      throw Object.assign(
        new Error('JSON required'),
        { status: 415 }
      );
    }

    if (req.body !== undefined) return req.body;

    let size = 0;
    const chunks = [];

    for await (const chunk of req) {
      size += chunk.length;

      if (size > 16384) {
        throw Object.assign(
          new Error('Request too large'),
          { status: 413 }
        );
      }

      chunks.push(chunk);
    }

    try {
      return JSON.parse(
        Buffer.concat(chunks).toString()
      );
    } catch {
      throw Object.assign(
        new Error('Invalid JSON'),
        { status: 400 }
      );
    }
  }

  function limited(key, max = 15) {
    const now = Date.now();

    for (const [k, v] of attempts) {
      if (v.until < now) attempts.delete(k);
    }

    if (
      attempts.size >= 10000 &&
      !attempts.has(key)
    ) return true;

    const v = attempts.get(key) || {
      count: 0,
      until: now + 900000
    };

    v.count++;
    attempts.set(key, v);

    return v.count > max;
  }

  async function handle(req, res, next) {
    const path = (
      req.originalUrl || req.url || ''
    ).split('?')[0];

    const isAuth = path.startsWith('/api/auth/');

    const isProtected =
      /^\/api\/(analyze|clarify|brief|generate)(?:\/|$)/
        .test(path);

    if (!isAuth && !isProtected) return next();

    if (!sql) {
      return send(res, 503, {
        message: 'Database is not configured'
      });
    }

    try {
      if (
        !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
        !origins.includes(req.headers.origin)
      ) {
        return send(res, 403, {
          message: 'Origin not allowed'
        });
      }

      if (isProtected) {
        const user = await userFor(req);

        if (!user) {
          return send(res, 401, {
            message: 'Sign in first'
          });
        }

        req.scopeTwinUser = user;
        return next();
      }

      if (
        path === '/api/auth/me' &&
        req.method === 'GET'
      ) {
        const user = await userFor(req);

        return send(
          res,
          user ? 200 : 401,
          user ? { user } : {
            message: 'Not signed in'
          }
        );
      }

      if (
        path === '/api/auth/logout' &&
        req.method === 'POST'
      ) {
        const token = readToken(req);

        if (token) {
          await sql`
            DELETE FROM auth_sessions
            WHERE token_hash = ${hash(token)}
          `;
        }

        res.setHeader('Set-Cookie', cookie('', 0));

        return send(res, 200, {
          message: 'Signed out'
        });
      }

      if (
        req.method !== 'POST' ||
        ![
          '/api/auth/register',
          '/api/auth/login'
        ].includes(path)
      ) {
        return send(res, 404, {
          message: 'Not found'
        });
      }

      if (
        limited(
          'ip:' + (req.socket.remoteAddress || 'unknown'),
          30
        )
      ) {
        return send(res, 429, {
          message: 'Too many attempts. Try again later.'
        });
      }

      const b = await body(req);

      const email =
        typeof b?.email === 'string'
          ? b.email.trim().toLowerCase()
          : '';

      const password = b?.password;

      const name =
        typeof b?.name === 'string'
          ? b.name.trim()
          : '';

      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        email.length > 254 ||
        typeof password !== 'string' ||
        password.length < 8 ||
        Buffer.byteLength(password) > 256
      ) {
        return send(res, 400, {
          message: 'Enter a valid email and password'
        });
      }

      if (limited('email:' + email)) {
        return send(res, 429, {
          message: 'Too many attempts. Try again later.'
        });
      }

      if (path.endsWith('/register')) {
        if (name.length < 2 || name.length > 100) {
          return send(res, 400, {
            message: 'Enter a name of 2–100 characters'
          });
        }

        const salt = randomBytes(16).toString('hex');
        const key = await scrypt(password, salt, 64);

        const id = randomBytes(16).toString('hex');
        const passwordHash =
          salt + ':' + key.toString('hex');

        const inserted = await sql`
          INSERT INTO auth_users (
            id, name, email, password_hash
          )
          VALUES (
            ${id}, ${name}, ${email}, ${passwordHash}
          )
          ON CONFLICT (email) DO NOTHING
          RETURNING id
        `;

        if (!inserted.length) {
          return send(res, 409, {
            message: 'Unable to register with this email'
          });
        }

        return send(res, 201, {
          message: 'Account created. Sign in.'
        });
      }

      const rows = await sql`
        SELECT * FROM auth_users
        WHERE email = ${email}
      `;

      const u = rows[0];

      const [salt, expected] = u
        ? u.password_hash.split(':')
        : [dummySalt, '00'.repeat(64)];

      const key = await scrypt(password, salt, 64);
      const expectedKey = Buffer.from(expected, 'hex');

      if (
        expectedKey.length !== key.length ||
        !timingSafeEqual(key, expectedKey) ||
        !u
      ) {
        return send(res, 401, {
          message: 'Invalid email or password'
        });
      }

      const old = readToken(req);

      if (old) {
        await sql`
          DELETE FROM auth_sessions
          WHERE token_hash = ${hash(old)}
        `;
      }

      await sql`
        DELETE FROM auth_sessions
        WHERE expires_at <= ${Date.now()}
      `;

      const token = randomBytes(32).toString('hex');

      await sql`
        INSERT INTO auth_sessions (
          token_hash, user_id, expires_at
        )
        VALUES (
          ${hash(token)},
          ${u.id},
          ${Date.now() + lifetime * 1000}
        )
      `;

      await sql`
        UPDATE auth_users
        SET last_login = NOW()
        WHERE id = ${u.id}
      `;

      res.setHeader(
        'Set-Cookie',
        cookie(token, lifetime)
      );

      return send(res, 200, {
        user: {
          id: u.id,
          name: u.name,
          email: u.email
        }
      });

    } catch (e) {
      return send(res, e.status || 500, {
        message: e.status
          ? e.message
          : 'Authentication service error'
      });
    }
  }

  return {
    middleware(req, res, next) {
      void handle(req, res, next);
    },
    close() {}
  };
}

export const scopeTwinAuth = createScopeTwinAuth();
