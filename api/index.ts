import app from '../server/index.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
export default function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || '/', 'http://internal');
  const route = url.searchParams.get('__st_route');
  const allowed = new Set(['health','auth/me','auth/login','auth/register','auth/logout','analyze','clarify','brief','generate']);
  if (route && allowed.has(route)) { url.searchParams.delete('__st_route'); req.url = '/api/' + route + url.search; }
  return app(req, res);
}
